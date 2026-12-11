'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fixture=require('./contract-helper.cjs');
const root=path.resolve(__dirname,'..'),evidence=path.join(root,'evidence','operations');
async function test(){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-operations-'));
  const retain=process.argv.includes('--keep-local-test-records');
  const server=retain?null:spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',temp]);
  let browser;
  const errors=[],external=[],passed=[];
  const pass=s=>{passed.push(s);console.log(s)};
  try{
    const origin=retain?'http://127.0.0.1:18848':(await once(server.stdout,'data'))[0].toString().trim();
    assert.ok((await(await fetch(origin+'/api/health')).json()).localGroupTest);
    browser=await chromium.launch({headless:true,channel:'chrome'});
    await fs.mkdir(evidence,{recursive:true});
    async function login(id){
      const c=await browser.newContext({viewport:{width:1360,height:900},timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
      await c.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();external.push(r.request().url());return r.abort()});
      const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5000);
      await p.goto(origin+'/login');await p.locator('[data-user="'+id+'"]').click();await p.getByRole('button',{name:'登录工作台'}).click();await p.locator('#metrics .metric').first().waitFor();return p;
    }
    const [aux,lead,gm]=await Promise.all(['lin','zhou','liu'].map(login));
    async function api(p,url,data,expected=200){
      const r=data?await p.request.post(origin+url,{headers:{Origin:origin,'X-Intake':'1'},data}):await p.request.get(origin+url);
      const body=await r.json();assert.equal(r.status(),expected,url+' '+JSON.stringify(body));return body;
    }
    async function fill(p,obj){
      const f=p.locator('#serviceForm');
      for(const [k,v] of Object.entries(obj)){
        const el=f.locator('[name="'+k+'"]');if(await el.evaluate(n=>n.tagName)==='SELECT')await el.selectOption(v);else await el.fill(v);
      }
    }
    async function save(p){await p.locator('#serviceForm button[type=submit]').click();try{await p.locator('#detail').waitFor({state:'hidden',timeout:3000})}catch{throw Error(await p.locator('#serviceForm').innerText())}}
    async function go(p,hash){const url=origin+'/intake#'+hash;if(p.url()===url)await p.reload();else await p.goto(url);await p.locator('#employee').filter({hasText:/经理|会计/}).waitFor()}
    const {today}=await api(gm,'/api/fee-ledger');const period=today.slice(0,7);
    await lead.getByRole('button',{name:'业务工单',exact:true}).click();await lead.getByRole('link',{name:'工商代办',exact:true}).click();
    for(const kind of ['工商注册','工商变更','工商注销']){
      await lead.getByRole('button',{name:kind,exact:true}).click();
      await fill(lead,{unit:'a',subject:kind+'演练',due:today,owner:'lin',proof:'虚构群委托'});await save(lead);
    }
    await lead.screenshot({path:path.join(evidence,'jobs.png')});
    const job=(await api(lead,'/api/field-jobs')).jobs.find(j=>j.kind==='工商注册');
    await api(gm,'/api/field-jobs',{unit:'a',id:job.id,version:1,action:'确认需求',proof:'模拟'},400);
    for(const action of ['确认需求','核验材料','登记提交','登记受理','登记领证或结果','登记成果交付','登记客户签收','归档全套资料']){
      await go(aux,'home');const row=aux.locator('#taskBox .todo-row').filter({hasText:'工商注册 · '+action});await row.getByRole('button').click();
      await fill(aux,{proof:'虚构 '+action+' 凭据'});await save(aux);
    }
    const done=(await api(gm,'/api/field-jobs')).jobs.find(j=>j.id===job.id);
    assert.equal(done.next,'已归档');assert.equal(done.events.length,9);assert.equal(done.events[0].name,'顾会计');assert.equal(done.events.at(-1).name,'许会计');
    await go(aux,'invoices');await aux.locator('[data-field="'+job.id+'"]').click();
    await aux.locator('[data-client-event]').first().click();await fill(aux,{recipient:'虚构群',proof:'测试发送记录'});await save(aux);
    await aux.locator('[data-field="'+job.id+'"]').click();await aux.getByRole('button',{name:'登记客户确认',exact:true}).click();
    await fill(aux,{proof:'虚构客户回复确认'});await save(aux);
    const message=(await api(gm,'/api/field-jobs')).jobs.find(j=>j.id===job.id).events.find(e=>e.message).message;
    assert.equal(message.ack_by,'lin');assert.equal(message.sent_proof,'测试发送记录');
    pass('从共享导航直接创建三类工商单，辅助会计逐节点办理到归档，总经理查到九条留痕。');
    for(const [index,method] of ['纸质签署','电子签署'].entries()){
      await go(aux,'contracts');await aux.getByRole('button',{name:'拟定服务合同'}).click();
      await fill(aux,{unit:'a',code:'QA-C'+index,scope:'虚构工商及四项专项服务与记账约定',start:new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10),zero:'50',active:'500'});
      await aux.locator('[name=draftFile]').setInputFiles(fixture.file);await save(aux);
      const c=(await api(aux,'/api/fee-ledger')).contracts.find(c=>c.code==='QA-C'+index);
      const bill={contract:c.id,period,due:today,activity:'有经营业务',proof:'隔离计费凭据'};
      await api(aux,'/api/fee-draft',bill,400);
      await api(lead,'/api/contract-review',{contract:c.id,action:'通过',proof:'越权检查'},403);
      await go(gm,'approvals');const contract=gm.locator('tr').filter({hasText:c.code});await contract.getByRole('button',{name:'审批合同'}).click();
      assert.equal((await gm.request.get(origin+'/api/contract-draft/'+c.id)).status(),200);
      if(!index){
        await fill(gm,{action:'退回',proof:'虚构费率需要修订'});await save(gm);
        await go(aux,'contracts');await aux.locator('tr').filter({hasText:c.code}).getByRole('button',{name:'修订并重提'}).click();
        await fill(aux,{active:'500',proof:'已复核档位并重传'});await aux.locator('[name=draftFile]').setInputFiles(fixture.file);await save(aux);
        await api(gm,'/api/contract-review',{contract:c.id,version:c.flow.events.at(-1).id,action:'通过',proof:'试用旧页面'},400);
        await go(gm,'approvals');await gm.locator('tr').filter({hasText:c.code}).getByRole('button',{name:'审批合同'}).click();
      }
      await fill(gm,{action:'通过',proof:'已核对虚构拟签稿'});await save(gm);
      await go(lead,'contracts');await lead.locator('tr').filter({hasText:c.code}).getByRole('button',{name:'签署归档'}).click();
      await fill(lead,{method,signed:today,ref:index?'QA-电子签署流水号':'QA-纸质档案柜'});await lead.locator('[name=original]').setInputFiles(fixture.signed);await save(lead);
      await lead.locator('tr').filter({hasText:c.code}).getByRole('button',{name:'登记入群交接'}).click();
      await fill(lead,{contact:'虚构双方经办',window:'1 个工作日',proof:'测试群约定'});await save(lead);
      assert.deepEqual(await(await gm.request.get(origin+'/api/contract-original/'+c.id)).body(),await fs.readFile(fixture.signed));
    }
    pass('纸签、电子签分别成功归档；总经理审阅拟签原件，未签不能计费，归档文件下载逐字节一致。');
    const contract=(await api(aux,'/api/fee-ledger')).contracts.find(c=>c.code==='QA-C0');
    const due=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
    await api(aux,'/api/fee-draft',{contract:contract.id,period,due,activity:'有经营业务',proof:'测试履约'});
    const getBill=async()=>(await api(gm,'/api/fee-ledger')).contracts.find(c=>c.id===contract.id).bills[0];
    const b=await getBill();await api(lead,'/api/fee-review',{bill:b.id,decision:'批准',proof:'测试独立核算'});
    await go(lead,'billing');await lead.locator('[data-notice="'+b.id+'"]').click();await fill(lead,{channel:'虚构银行测试账户',recipient:'虚构测试群',proof:'模拟发送，无外部消息'});await save(lead);
    assert.equal((await getBill()).notices.length,1);
    for(const kind of ['缓交','减免']){
      await go(aux,'billing');await aux.locator('[data-adjust="'+b.id+'"]').click();
      await fill(aux,kind==='减免'?{kind,amount:'100',proof:'演练减免'}:{kind,due:new Date(Date.parse(due+'T12:00:00Z')+86400000).toISOString().slice(0,10),proof:'演练缓交'});await save(aux);
      const req=(await getBill()).requests[0];await api(lead,'/api/fee-request',{id:req.id,action:'通过',proof:'越权检查'},403);
      await go(gm,'approvals');await gm.locator('[data-request="'+req.id+'"]').click();await fill(gm,{action:'通过',proof:'测试审批意见'});await save(gm);
    }
    assert.equal((await getBill()).upcoming,false);assert.equal((await getBill()).unpaid,40000);
    for(const [p,amount] of [[lead,'150'],[gm,'250']]){
      await go(p,'billing');await p.locator('[data-receive="'+contract.id+'"]').click();await fill(p,{channel:'银行转账',ref:'QA-'+amount,amount,from:period,to:period});await save(p);
      const snapshot=await getBill();assert.equal(snapshot.unpaid,amount==='150'?25000:0);
    }
    assert.ok(!(await api(gm,'/api/tasks')).some(t=>t.kind==='notice'&&t.key===b.id));
    pass('到期前七天登记缴费通知，缓交按新日期重算，减免冲减未收，主管与总经理分别到账，结清后撤下提醒。');
    await go(gm,'home');await gm.locator('#executiveBoard h2').waitFor();await gm.screenshot({path:path.join(evidence,'manager.png')});
    await lead.setViewportSize({width:390,height:844});await go(lead,'invoices');
    assert.equal(await lead.locator('#fieldNew button:visible').count(),3);
    assert.ok(await lead.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await require('./fresh-cases.cjs')({aux,lead,gm,go,api,fill,save,pass,today,period,origin,contract,evidence});
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    await fs.writeFile(path.join(evidence,'checks.json'),JSON.stringify({passed,external,errors,jobHistory:done.events,finalBill:await getBill(),at:new Date().toISOString()},null,2));
  }finally{if(browser)await browser.close();if(server){server.kill();await once(server,'exit')}await fs.rm(temp,{recursive:true,force:true})}
}
test().catch(err=>{console.error(err);process.exitCode=1});

