'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const url=process.argv[2]||'http://127.0.0.1:18993/';
(async()=>{
  const b=await chromium.launch({channel:'chrome'});
  const errors=[],outside=[];
  try {
    async function open(width){
      const p=await b.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
      p.setDefaultTimeout(5500);
      p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
      p.on('request',r=>{if(new URL(r.url()).origin!==new URL(url).origin || r.method()!=='GET')outside.push(r.url())});
      p.on('response',r=>{if(r.status()>=400)errors.push([r.url(),r.status()])});
      await p.goto(url+'#lin//docs');
      await p.waitForSelector('#manualNew');
      return p;
    }
    const p=await open(390);
    const click=name=>p.getByRole('button',{name,exact:true}).click();
    const link=name=>p.getByRole('link',{name,exact:true}).click();
    const wait=txt=>p.locator('#snapshot').filter({hasText:txt}).waitFor();
    const field=n=>p.locator('#manualForm [name="'+n+'"]');
    const screenshot=async name=>{
      if(process.env.TRIAL_SHOTS)await p.screenshot({path:process.env.TRIAL_SHOTS+'/'+name+'.png',fullPage:true});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('dialog[open]')].every(d=>d.scrollWidth<=d.clientWidth+1)),name+' 横向滚动');
    };
    await screenshot('mobile');
    await click('手动录入资料');await click('填入虚构示例');await screenshot('form');
    await field('amount').fill('0.001');await click('保存并交主办确认');
    await p.locator('#manualForm [role=alert]').filter({hasText:'两位小数'}).waitFor();
    await field('amount').fill('1280');await click('保存并交主办确认');await wait('手动录入记录 · 1');
    await p.reload();await wait('手动录入记录 · 1');
    await link('2 主办核对');await click('确认归属');assert.equal(await field('unit').inputValue(),'');
    await field('unit').selectOption('a');await field('item').selectOption({label:'采购合同'});
    await click('确认归属，待补原件');await wait('待补原件 1');await screenshot('principal');
    await link('3 主管查缺件');await wait('尚缺 3 项');await wait('尚缺 2 项');await screenshot('missing');
    await p.setViewportSize({width:1360,height:910});
    await p.goto(url+'#lin//docs');await click('补交原件');await click('提交虚构样张');await wait('原件台账 · 1 份');
    await link('2 主办核对');await click('核对样张归属');await field('unit').selectOption('b');await field('project').selectOption('4');
    await click('确认并归档');await p.locator('#manualForm [role=alert]').filter({hasText:'抬头不符'}).waitFor();
    await field('unit').selectOption('a');await field('project').selectOption('3');await click('确认并归档');
    await click('关联已归档原件');await field('doc').selectOption({index:1});await click('确认关联原件');
    await wait('已补原件');await link('3 主管查缺件');await wait('尚缺 2 项');
    assert.equal(await p.locator('.trial-list .unit-status').filter({hasText:'尚缺 2 项'}).count(),2);await screenshot('overview');
    await p.locator('#scope').selectOption('b');await p.waitForFunction(()=>location.hash==='#zhou/b/home');
    assert.equal(await p.locator('.trial-list section').count(),1);
    await p.goto(url+'#lin//contracts');await click('手动录入合同');await click('填入虚构示例');await click('保存要点，待补拟签稿');
    await click('补传拟签稿');await click('模拟补传并送审');await link('切换总经理审批');await click('审批合同');
    await field('review').fill('已核对测试稿');await click('提交审批决定');await link('切换主管会计签署');
    await click('手动登记签署');await field('ref').fill('虚构档案 01');await click('保存签署信息，待补原件');
    await click('补传签署原件');await click('模拟补传并归档');await wait('已签归档');
    await p.goto(url+'#lin//monthly');await click('手动登记交接');
    await field('unit').selectOption('b');
    for(const [k,v] of Object.entries({name:'纸质单据测试',materialPlace:'柜 02',recipient:'测试人',sent:'2025-12-10T09:00',evidence:'交接单 QA-123',explanation:'本次仅登记'}))await field(k).fill(v);
    await click('保存交接记录');await wait('纸质单据测试');
    await p.goto(url+'#zhou//logs');await wait('手动登记阶段性交接');await wait('模拟补签署原件并归档');await wait('关联归档原件');
    const other=await open(375);assert.match(await other.locator('#manualLedger').innerText(),/暂无手填/);await other.close();
    await click('重置演练');await click('确认重置');await wait('本次演练还没有记录');
    await p.goto(url+'#lin//docs');await click('手动录入资料');await click('填入虚构示例');await field('name').fill('<b>演练</b>');
    await click('保存并交主办确认');await wait('<b>演练</b>');await click('作废');await field('reason').fill('虚构误录');await click('确认作废');await wait('已作废');
    await click('重置演练');await click('确认重置');
    const keys=await p.evaluate(()=>Object.keys(JSON.parse(document.getElementById('views').textContent).views));
    for(const hash of keys){
      await p.evaluate(hash=>{location.hash=hash},hash);
      await p.waitForFunction(key=>document.querySelector('a[aria-current="page"]')?.getAttribute('href')==='#'+key,hash);
      assert.ok((await p.locator('#snapshot').innerText()).length>10,hash);
    }
    assert.equal(keys.length,168);assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    console.log('通过：手填、异常金额、刷新、跨单位拦截、补件关联、主管缺件 5→4、合同全链、阶段性交接、办理记录、作废、重置、独立会话及 168 种页面；无外部或写入请求。');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
