'use strict';
// Run against a fresh, loopback-only test group. Never reuse the installed desk or its database.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');

async function run(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'yf-manual-flow-'));
  const server=spawn('python3',['-B','-u',path.resolve(__dirname,'../server.py'),
    '--local-group-test','--port','0','--data-dir',dir],{stdio:['ignore','pipe','inherit']});
  let browser;
  try{
    const origin=await Promise.race([
      once(server.stdout,'data').then(([buffer])=>buffer.toString().trim()),
      once(server,'exit').then(()=>{throw Error('测试服务启动失败')})
    ]);
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
    const health=await (await fetch(origin+'/api/health')).json();
    assert.ok(health.demo&&health.localGroupTest);
    browser=await chromium.launch({channel:'chrome',headless:true});
    const errors=[],external=[];
    const get=async(p,url)=>{
      const r=await p.request.get(origin+url);
      assert.equal(r.status(),200,url);
      return r.json();
    };
    const enter=async(user)=>{
      const p=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block',
        ...(user==='lin'?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{})});
      p.setDefaultTimeout(8000);
      p.on('pageerror',error=>errors.push(error.message));
      await p.route('**/*',route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        external.push(route.request().url());return route.abort();
      });
      await p.goto(origin+'/login');
      await p.locator('[data-user="'+user+'"]').click();
      await p.locator('#loginForm [type=submit]').click();
      await p.locator('#metrics .metric').first().waitFor();
      assert.equal((await get(p,'/api/context')).employee,user);
      return p;
    };
    const [aux,main,supervisor]=await Promise.all(['lin','chen','zhou'].map(enter));
    const unit=id=>supervisor.locator('[data-company="'+id+'"]');
    const count=async(a,b)=>{
      for(const [id,n] of [['a',a],['b',b]]){
        await unit(id).locator('.unit-status').filter({hasText:'尚缺 '+n+' 项'}).waitFor();
      }
    };
    const submit=async(p,manual=true)=>{
      const dlg=p.locator(manual?'#manualDialog':'#detail');
      await dlg.locator('button[type=submit]').click();
      try{await dlg.waitFor({state:'hidden'})}
      catch(err){throw Error((await dlg.innerText())+'\n'+err.message)}
    };
    await count(3,2);
    await aux.goto(origin+'/intake#docs');
    await aux.locator('#manualNew').click();
    const form=aux.locator('#manualForm');
    await form.locator('[name=hint]').selectOption('a');
    await aux.locator('#manualDialog [data-example]').click();
    assert.equal(await form.locator('[name=name]').inputValue(),'采购合同');
    assert.ok(await aux.locator('#manualDialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await form.locator('[name=amount]').fill('12.345');
    await form.locator('[type=submit]').click();
    await form.locator('[role=alert]').filter({hasText:'小数'}).waitFor();
    assert.equal((await get(aux,'/api/manual-intake')).length,0);
    await form.locator('[name=amount]').fill('1280.00');
    await submit(aux);
    await aux.reload();
    await aux.locator('#manualLedger article').filter({hasText:'待确认'}).waitFor();
    assert.equal((await get(aux,'/api/documents')).length,0);
    const note=(await get(aux,'/api/manual-intake'))[0];
    assert.equal(note.actor,'lin');assert.equal(note.amount,'1280.00');assert.equal(note.unit,null);
    const req=(await get(main,'/api/checklist?period='+note.period)).find(x=>x.unit==='a'&&x.label==='采购合同');
    await main.reload();
    await main.locator('#taskBox .todo-row').filter({hasText:'确认手填资料 · 采购合同'}).locator('button').click();
    await main.locator('[data-manual=review]').click();
    const review=main.locator('#manualForm');
    assert.equal(await review.locator('[name=unit]').inputValue(),'');
    await review.locator('[name=unit]').selectOption('a');
    await review.locator('[name=item]').selectOption({label:'采购合同'});
    await submit(main);
    await supervisor.reload();
    await count(3,2);
    const pending=await unit('a').locator('.manual-home').innerText();
    assert.match(pending,/采购合同.*录入.*确认/);
    assert.equal(await unit('b').locator('.manual-home').count(),0);
    assert.equal((await get(main,'/api/manual-intake'))[0].item,req.id);
    console.log('通过：手机宽度手填与金额校验、刷新、主办首页接单、同群二选一、缺件仍为 3 / 2。');

    await aux.reload();
    await aux.locator('[data-manual=upload]').click();
    const filename='YF-QA-A-01.pdf';
    await aux.locator('#details .sample-line').filter({hasText:filename}).locator('input').check();
    await aux.locator('[data-demo-import]').click();
    await aux.locator('#records article').filter({hasText:filename}).filter({hasText:'待确认'}).waitFor({timeout:40000});
    await main.reload();
    const file=main.locator('#records article').filter({hasText:filename});
    await file.locator('[data-unit]').selectOption('a');
    // Archive first as supporting evidence. Explicit linking must be what covers the item.
    await file.locator('[data-item]').selectOption('extra');
    await file.locator('[data-confirm]').click();
    await file.locator('.label').filter({hasText:'已归档'}).waitFor();
    await supervisor.reload();await count(3,2);
    await main.locator('[data-manual=link]').click();
    const doc=(await get(main,'/api/documents'))[0];
    await review.locator('[name=doc]').selectOption(doc.id);
    await submit(main);
    await main.locator('#manualLedger article').filter({hasText:'已补原件'}).waitFor();
    await main.locator('[data-manual=detail]').click();
    const events=main.locator('#manualDialog ol li');
    assert.equal(await events.count(),3);
    assert.match(await events.last().innerText(),/关联归档原件.*YF-QA-A-01/);
    await main.locator('#manualDialog [data-close]').click();
    await supervisor.reload();await count(2,2);
    const matched=unit('a').locator('tr').filter({hasText:'采购合同'});
    assert.match(await matched.innerText(),/已收齐/);
    assert.ok((await matched.innerText()).includes(filename));
    assert.equal(await unit('a').locator('.manual-home').count(),0);
    await supervisor.goto(origin+'/intake#logs');
    const logs=supervisor.locator('#serviceBody tbody tr').filter({hasText:'手动收件'}).filter({hasText:'采购合同'});
    await logs.nth(2).waitFor();
    assert.equal(await logs.count(),3);
    await supervisor.locator('#unitFilter').selectOption('b');
    await logs.first().waitFor({state:'detached'});
    const saved=(await get(supervisor,'/api/manual-intake'))[0];
    assert.equal(saved.doc,doc.id);
    assert.deepEqual(saved.events.map(x=>x.actor),['lin','chen','chen']);
    console.log('通过：白名单原件补交、主办归档及关联、三步办理记录、单位筛选、缺件更新为 2 / 2。');

    // Unit B has no files. A phase handover must not count as a monthly financial report.
    const today=(await get(supervisor,'/api/fee-ledger')).today;
    async function phase(p,action,fields){
      const url=origin+'/intake#monthly';
      if(p.url()===url)await p.reload();else await p.goto(url);
      await p.locator('#serviceBody [data-month-unit=b]').click();
      const panel=p.locator('#serviceForm');
      await panel.locator('[name=action]').selectOption(action);
      for(const [name,value] of Object.entries(fields)){
        const target=panel.locator('[name='+name+']');
        if(await target.evaluate(el=>el.tagName)==='SELECT')await target.selectOption(value);
        else await target.fill(value);
      }
      await submit(p,false);
    }
    await phase(supervisor,'安排',{owner:'lin',reviewer:'zhou',due:today,proof:'虚构排班单 QA-01'});
    await phase(aux,'提交复核',{proof:'虚构测试核对记录 QA-02'});
    await phase(supervisor,'通过复核',{proof:'虚构复核结论 QA-03'});
    await phase(aux,'登记申报回执',{filed:today+'T00:00',receipt:'模拟回执 QA-04',proof:'模拟告知依据 QA-05'});
    await phase(aux,'阶段性资料交接',{reportDoc:'manual',materialName:'虚构纸质清单',materialPlace:'隔离档案测试柜 QA-06',
      recipient:'演练接收人',sent:today+'T00:00',evidence:'模拟交接单 QA-07',explanation:'仅阶段性核对清单'});
    await aux.reload();
    await aux.locator('#serviceBody [data-month-unit=b]').click();
    const history=aux.locator('#details .change-log');
    assert.match(await history.innerText(),/阶段性交付（手动登记）.*虚构纸质清单/);
    assert.match(await history.innerText(),/QA-06/);
    const b=(await get(supervisor,'/api/month-service?period='+note.period)).units.find(x=>x.id==='b');
    assert.equal(b.files.length,0);assert.equal(b.plan.stage,'待交付');assert.equal(b.plan.reports.length,0);
    assert.equal(b.plan.deliveries.length,1);assert.equal(b.plan.deliveries[0].report_doc,null);
    assert.equal(JSON.parse(b.plan.deliveries[0].missing).length,2);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('通过：无附件阶段交接、原件位置留痕、仍缺 2 项、月报保持待交付，无对外请求和页面异常。');
  }finally{
    if(browser)await browser.close();
    if(server.exitCode===null&&server.signalCode===null){server.kill();await once(server,'exit')}
    await fs.rm(dir,{recursive:true,force:true});
  }
}
run().catch(err=>{console.error(err);process.exitCode=1});
