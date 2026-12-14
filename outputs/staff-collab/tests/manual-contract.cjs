'use strict';
// Uses a temporary loopback database and the two bundled fictional contract files.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fixture=require('./contract-helper.cjs');
async function run(){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-manual-contract-'));
  const proc=spawn('python3',['-B','-u',path.resolve(__dirname,'../server.py'),'--port','0','--local-group-test','--data-dir',temp],{stdio:['ignore','pipe','inherit']});
  const errors=[],outside=[];
  let browser;
  try{
    const origin=await Promise.race([
      once(proc.stdout,'data').then(([chunk])=>chunk.toString().trim()),
      once(proc,'exit').then(()=>{throw Error('测试服务未启动')})
    ]);
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
    browser=await chromium.launch({channel:'chrome',headless:true});
    async function login(id){
      const page=await browser.newPage({timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
      await page.route('**/*',r=>{
        if(new URL(r.request().url()).origin===origin)return r.continue();
        outside.push(r.request().url());return r.abort();
      });
      page.setDefaultTimeout(5000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/login');
      await page.locator('[data-user="'+id+'"]').click();
      await page.getByRole('button',{name:'登录工作台'}).click();
      await page.locator('#metrics .metric').first().waitFor();
      return page;
    }
    const [aux,lead,gm]=await Promise.all(['lin','zhou','liu'].map(login));
    async function api(p,url,data,expected=200){
      const r=data?await p.request.post(origin+url,{headers:{Origin:origin,'X-Intake':'1'},data}):await p.request.get(origin+url);
      assert.equal(r.status(),expected,url+' '+await r.text());
      return r.json();
    }
    async function go(p,hash){
      const url=origin+'/intake#'+hash;
      if(p.url()===url)await p.reload();else await p.goto(url);
      await p.locator('#employee').filter({hasText:/经理|会计/}).waitFor();
    }
    async function fill(p,values){
      for(const [k,v] of Object.entries(values)){
        const el=p.locator('#serviceForm [name="'+k+'"]');
        if(await el.evaluate(n=>n.tagName)==='SELECT')await el.selectOption(v);
        else await el.fill(v);
      }
    }
    const button=(p,name)=>p.getByRole('button',{name,exact:true});
    const input=(p,name)=>p.locator('#serviceForm [name="'+name+'"]');
    async function save(p){
      await p.locator('#serviceForm button[type=submit]').click();
      try{await p.locator('#detail').waitFor({state:'hidden',timeout:2500})}
      catch{throw Error(await p.locator('#serviceForm').innerText())}
    }
    const record=async()=> (await api(gm,'/api/fee-ledger')).contracts.find(c=>c.code==='QA-MANUAL');
    const tasks=async p=>(await api(p,'/api/tasks')).filter(t=>t.kind==='contract').map(t=>t.label);
    const {today}=await api(aux,'/api/fee-ledger');
    const fields={unit:'a',code:'QA-MANUAL',scope:'虚构合同要点',start:today,active:'530',zero:'100'};
    const source='演练档案柜第 1 层';
    await aux.setViewportSize({width:390,height:844});
    await go(aux,'contracts');await button(aux,'拟定服务合同').click();
    await aux.getByLabel('手动录入').check();
    assert.equal(await input(aux,'draftFile').isDisabled(),true);
    await fill(aux,fields);
    assert.equal(await aux.locator('#serviceForm').evaluate(f=>f.checkValidity()),false);
    await fill(aux,{draftLocation:source});
    await aux.getByLabel('上传文件').check();
    assert.equal(await input(aux,'draftLocation').isDisabled(),true);
    await aux.getByLabel('手动录入').check();
    assert.ok(await aux.locator('#detail').evaluate(d=>d.scrollWidth<=d.clientWidth));
    await save(aux);
    let c=await record();
    const key=c.id;
    const bill={contract:key,period:today.slice(0,7),due:today,activity:'有经营业务',proof:'演练履约'};
    const approve=()=>({contract:key,version:c.flow.events.at(-1).id,action:'通过',proof:'演练'});
    assert.equal(c.flow.status,'待补拟签稿');
    assert.ok(c.flow.events.at(-1).proof.includes(source));
    assert.equal(c.draftName,'');
    assert.deepEqual(await tasks(aux),['待补拟签稿 · QA-MANUAL']);
    assert.deepEqual(await tasks(gm),[]);
    await api(gm,'/api/contract-draft/'+key,null,400);
    await api(aux,'/api/fee-draft',bill,400);
    await api(gm,'/api/contract-review',approve(),400);
    await api(gm,'/api/contract-manual-draft',{...fields,draftLocation:source},403);
    await go(aux,'home');
    await aux.locator('#taskBox .todo-row').filter({hasText:'待补拟签稿'}).getByRole('button').click();
    await aux.getByRole("heading",{name:"补传拟签稿"}).waitFor();
    assert.equal(await input(aux,'active').inputValue(),'530');
    assert.equal(await input(aux,'code').inputValue(),c.code);
    assert.ok((await aux.locator('#details').innerText()).includes(source));
    assert.ok(await aux.locator('#detail').evaluate(d=>d.scrollWidth<=d.clientWidth));
    await input(aux,'draftFile').setInputFiles(fixture.file);await save(aux);
    c=await record();
    assert.equal(c.flow.status,'待总经理审批');
    assert.deepEqual(await tasks(gm),['待总经理审批 · QA-MANUAL']);
    assert.deepEqual(await(await gm.request.get(origin+'/api/contract-draft/'+key)).body(),await fs.readFile(fixture.file));
    await api(gm,'/api/contract-review',{...approve(),action:'退回'});
    await go(aux,'contracts');await button(aux,'修订并重提').click();
    await aux.getByLabel('手动录入').check();
    await fill(aux,{proof:'演练修订',active:'550',draftLocation:'演练修订稿'});
    await save(aux);
    await api(gm,'/api/contract-draft/'+key,null,400);
    await api(gm,'/api/contract-review',approve(),400);
    await button(aux,'补传拟签稿').click();
    await input(aux,'draftFile').setInputFiles(fixture.file);await save(aux);
    c=await record();assert.equal(c.active_fee,55000);
    await go(gm,'approvals');await button(gm,'审批合同').click();
    await fill(gm,{proof:'已核对演练合同'});await save(gm);
    c=await record();assert.equal(c.flow.status,'待签署');
    await api(aux,'/api/contract-manual-sign',{contract:key,method:'纸质签署',signed:today,ref:source},400);
    await go(lead,'contracts');await button(lead,'签署归档').click();
    await lead.getByLabel('手动录入').check();
    await fill(lead,{method:'电子签署',signed:today,ref:'QA-sign-01'});
    await save(lead);
    c=await record();
    assert.equal(c.flow.status,'待补签署原件');
    assert.equal(c.flow.digest,null);
    assert.deepEqual(await tasks(lead),['待补签署原件 · QA-MANUAL']);
    await api(gm,'/api/contract-original/'+key,null,400);
    await api(aux,'/api/fee-draft',bill,400);
    await api(lead,'/api/contract-onboarding',{contract:key},400);
    await go(lead,'contracts');await button(lead,'补传签署原件').click();
    assert.equal(await input(lead,'ref').inputValue(),'QA-sign-01');
    assert.equal(await input(lead,'signed').inputValue(),today);
    assert.equal(await input(lead,'method').inputValue(),'电子签署');
    await input(lead,'original').setInputFiles(fixture.signed);await save(lead);
    c=await record();assert.equal(c.flow.status,'已签归档');
    assert.equal(c.flow.events.at(-2).actor,'zhou');
    assert.deepEqual(await tasks(lead),[]);
    assert.deepEqual(await(await gm.request.get(origin+'/api/contract-original/'+key)).body(),await fs.readFile(fixture.signed));
    await api(aux,'/api/fee-draft',bill);
    assert.equal((await record()).bills[0].amount,55000);
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    console.log('手录合同、补传、退回修订、独立审批、签署登记及原件归档完成。待补状态下禁止审批或计费，手机表单无横向溢出。');
  }finally{
    if(browser)await browser.close();
    if(proc.exitCode===null){const done=once(proc,'exit');proc.kill();await done}
    await fs.rm(temp,{recursive:true,force:true});
  }
}
run().catch(err=>{console.error(err);process.exitCode=1});
