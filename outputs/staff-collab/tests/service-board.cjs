'use strict';
const fixture=require('./contract-helper.cjs');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const root=path.resolve(__dirname,'..'),evidence=path.join(root,'evidence','service-board');

async function run(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-month-fee-'));
  const retain=process.argv.includes('--keep-local-test-records');
  const server=retain?null:spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',tmp]);
  let chrome;
  try{
    const origin=retain?'http://127.0.0.1:18848':(await once(server.stdout,'data'))[0].toString().trim();
    const health=await (await fetch(origin+'/api/health')).json();
    assert.ok(health.demo&&health.localGroupTest,'须为本机隔离测试群');
    await fs.mkdir(evidence,{recursive:true});
    chrome=await chromium.launch({channel:'chrome',headless:true});
    const errors=[],external=[],passed=[];
    const pass=name=>{passed.push(name);console.log('通过',name)};
    async function session(user){
      const c=await chrome.newContext({viewport:{width:1470,height:940},timezoneId:'Asia/Shanghai'});
      await c.route('**/*',r=>{
        if(new URL(r.request().url()).origin===origin)return r.continue();
        external.push(r.request().url());return r.abort();
      });
      const p=await c.newPage();p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(e.message));
      await p.goto(origin+'/intake');await p.locator('[data-user="'+user+'"]').click();
      await p.getByRole('button',{name:'登录工作台'}).click();await p.locator('#metrics .metric').first().waitFor();
      return p;
    }
    const [lin,chen,zhou,liu]=await Promise.all(['lin','chen','zhou','liu'].map(session));
    async function api(p,url,data){
      return p.evaluate(async({url,data})=>{
        const r=await fetch(url,data?{method:'POST',headers:{'X-Intake':'1','Content-Type':'application/json'},body:JSON.stringify(data)}:{});
        return {status:r.status,body:await r.json()};
      },{url,data});
    }
    const ledger=async()=> (await api(zhou,'/api/fee-ledger')).body;
    const empty=await ledger();
    assert.equal(empty.contracts.length,0,'本轮需要空白收费台账，以免覆盖留存的演练数据');
    const today=empty.today, month=today.slice(0,7), next=empty.nextMonth;
    const prior=new Date(Date.parse(month+'-01T12:00:00Z')-86400000).toISOString().slice(0,7);
    const yesterday=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10);
    const future=next+'-15';
    async function fill(p,data){
      const f=p.locator('#serviceForm');
      for(const [name,val] of Object.entries(data)){
        const el=f.locator('[name="'+name+'"]');
        if(await el.evaluate(n=>n.tagName==='SELECT'))await el.selectOption(val);else await el.fill(val);
      }
    }
    async function save(p){
      await p.locator('#serviceForm button[type=submit]').click();
      try{await p.locator('#detail').waitFor({state:'hidden',timeout:2200})}
      catch(e){throw Error('表单未保存 · '+await p.locator('#serviceForm [role=alert]').innerText(),{cause:e})}
    }
    async function page(p,menu,title){
      const group=p.getByRole('button',{name:menu==='服务收费'?'客户与收费':'资料与交付',exact:true});
      if(await group.getAttribute('aria-expanded')!=='true')await group.click();
      await p.getByRole('link',{name:menu,exact:true}).click();
      await p.waitForURL(menu==='服务收费'?'**/intake#billing':'**/intake#monthly');
      await p.locator('#serviceTitle').waitFor();
    }
    const homeA=zhou.locator('#homeBody [data-month-unit=a]');
    const before=await api(zhou,'/api/month-service?period='+month);
    assert.equal(before.body.units.find(u=>u.id==='a').plan,null,'该月已排期，保留原记录');
    await homeA.click();await fill(zhou,{owner:'lin',reviewer:'liu',due:future,proof:'虚构服务约定，测试交付期限'});await save(zhou);
    const current=await api(zhou,'/api/month-service?period='+month);
    assert.equal(current.body.units.find(u=>u.id==='a').plan.stage,'待办理');
    assert.equal(current.body.units.find(u=>u.id==='b').plan,null);
    await Promise.all([page(lin,'申报与交付','进入月度进度表'),page(liu,'申报与交付','进入月度进度表')]);
    const phase=async(p,action,proof)=>{
      await p.locator('#refreshService').click();
      const label=action==='提交复核'?'提交账务复核':'复核账务';
      await p.locator('#serviceBody [data-month-unit=a]').filter({hasText:label}).click();await fill(p,{action,proof});await save(p);
    };
    const unauthorized=await api(lin,'/api/month-service',{unit:'a',period:month,version:1,action:'通过复核',proof:'隔离校验'});
    assert.equal(unauthorized.status,403);
    await phase(lin,'提交复核','底稿 QA-11，采购合同仍待回传，已列明缺件');
    await zhou.reload();await zhou.getByText('待 陆经理 处理',{exact:true}).waitFor();
    await phase(liu,'退回','补充银行对账单说明');
    await phase(lin,'提交复核','已补充虚构对账说明 QA-12');
    await phase(liu,'通过复核','已核对该单位报告和附注');
    await lin.locator('#refreshService').click();await lin.locator('#serviceBody [data-month-unit=a]').filter({hasText:'登记申报回执'}).click();
    await fill(lin,{action:'登记申报回执',filed:today+'T00:00',receipt:'模拟回执',proof:'模拟客户通知记录'});await save(lin);
    await require('./report-helper.cjs')(origin,chen,liu,lin,'a',month,'虚构客户甲 · 交付回执 QA-DEL-01');
    await zhou.reload();
    await zhou.locator('#homeBody').getByText(/QA-DEL-01/).waitFor();
    await zhou.locator('#homeBody .ledger').first().screenshot({path:path.join(evidence,'month.png')});
    await zhou.locator('#focusMonth').fill(next);
    await zhou.waitForFunction(()=>document.querySelector('#homeBody .ledger')?.innerText.includes('待安排')&&!document.querySelector('#homeBody .ledger')?.innerText.includes('QA-DEL-01'));
    await zhou.locator('#focusMonth').fill(month);
    pass('按单位与月份共享分工、缺件与交付凭据，支持退回和独立复核');
    await Promise.all([lin,chen,zhou].map(p=>page(p,'服务收费','进入共享收费台账')));
    async function contract(unit,code,mode,extra){
      await zhou.getByRole('button',{name:'拟定服务合同'}).click();
      await zhou.locator('[name=draftFile]').setInputFiles(fixture.file);
      await fill(zhou,{unit,code,scope:'虚构服务约定',start:prior+'-01',template:'固定计费',zero:'100',active:'500',mode,...extra});await save(zhou);await fixture.sign(liu,zhou,(await ledger()).contracts.find(c=>c.unit===unit&&c.code===code),today);
    }
    await contract('a','QA-共享编号','预存抵扣',{forecast:'500'});
    await contract('b','QA-共享编号','包期预付',{expiry:today,leadDays:'5'});
    const [a,b]=(await ledger()).contracts;
    async function accountAction(p,id,button,data){
      await p.locator('#refreshService').click();
      const box=p.locator('[data-account="'+id+'"]');
      await box.getByRole('button',{name:button,exact:true}).click();
      await fill(p,data);await save(p);
    }
    const pay=(id,ref,amount,from,to)=>accountAction(zhou,id,'确认到账',{ref,amount,from,to});
    const draft=(id,due)=>accountAction(lin,id,'起草账单',{period:month,due,activity:'有经营业务',proof:'虚构月度合同已履约'});
    const approve=id=>accountAction(zhou,id,'复核账单',{decision:'批准',proof:'独立核对合同及月度数据'});
    await pay(a.id,'QA-A-700','700',month,next);
    await draft(a.id,yesterday);
    assert.equal((await ledger()).contracts[0].overdue,0);
    const ownDraft=(await ledger()).contracts[0].bills[0];
    assert.equal((await api(lin,'/api/fee-review',{bill:ownDraft.id,decision:'批准',proof:'本人尝试'})).status,403);
    await approve(a.id);await draft(b.id,yesterday);await approve(b.id);
    await pay(b.id,'QA-B-100','100',month,month);
    const repeat={contract:b.id,ref:'QA-B-100',amount:'100',from:month,to:month};
    await Promise.all([1,2].map(async()=>assert.equal((await api(zhou,'/api/fee-payment',repeat)).status,200)));
    assert.equal((await api(zhou,'/api/fee-payment',{...repeat,amount:'110'})).status,400);
    const one=await ledger(),ra=one.contracts[0],rb=one.contracts[1];
    assert.equal(ra.balance,20000);assert.equal(ra.overdue,0);assert.equal(ra.nextAvailable,20000);assert.match(ra.renewal,/300/);
    assert.equal(rb.balance,0);assert.equal(rb.overdue,40000);assert.equal(rb.bills[0].allocations.length,1);
    assert.match(rb.renewal,/包期/);
    await zhou.reload();await zhou.locator('#serviceBody').getByText(/应催 ¥400/).waitFor();
    await zhou.locator('#serviceBody').screenshot({path:path.join(evidence,'fees.png')});
    await zhou.getByLabel('切换当前服务企业').selectOption('a');
    await zhou.locator('#serviceBody').getByText('当前无逾期账款。').waitFor();
    await zhou.getByLabel('切换当前服务企业').selectOption('');
    pass('A 单位实收 700 元、核销 500 元，余 200 元；预计续费差 300 元，逾期为零');
    pass('同群 B 单位相同合同编号独立结算，500 元账单到期只催未结的 400 元');
    await pay(b.id,'QA-B-NEXT','900',next,next);
    let row=(await ledger()).contracts[1];assert.equal(row.balance,90000);assert.equal(row.overdue,40000);
    await pay(b.id,'QA-B-400','400',month,month);
    row=(await ledger()).contracts[1];assert.equal(row.balance,90000);assert.equal(row.overdue,0);
    pass('到账晚于出账可抵扣，专属下期的 900 元不跨期核销；补款即清除逾期');
    await zhou.getByRole('button',{name:'拟定服务合同'}).click();
    await zhou.locator('[name=draftFile]').setInputFiles(fixture.file);
    await fill(zhou,{unit:'a',scope:'隔离约定',code:'QA-标准',start:prior+'-01',template:'标准计费',zero:'90',
      category:'代理记账（小规模纳税人）',discount:'90',mode:'按月后付'});await save(zhou);
    const std=(await ledger()).contracts.find(c=>c.code==='QA-标准');
    await fixture.sign(liu,zhou,std,today);
    const terms={contract:std.id,activity:'有经营业务',period:prior,due:today,sales:'500000',months:'1',proof:'虚构开票台账'};
    let r=await api(chen,'/api/fee-draft',terms);assert.equal(r.body.amount,45000);
    const records=async()=>(await ledger()).contracts.find(c=>c.id===std.id);
    const bill=(await records()).bills[0].id;
    assert.equal((await api(chen,'/api/fee-review',{bill,decision:'批准',proof:'本人操作'})).status,403);
    await accountAction(zhou,std.id,'复核账单',{decision:'批准',proof:'50 万元为含上限的 6000 元年费档'});
    assert.equal((await records()).overdue,0);
    await accountAction(lin,std.id,'起草账单',{period:month,due:future,activity:'有经营业务',sales:'500000.01',months:'2',proof:'第二个月过档'});
    await approve(std.id);const rates=await records();assert.equal(rates.bills[0].amount,63000);assert.equal(rates.overdue,0);
    assert.equal((await api(lin,'/api/fee-draft',{...terms,period:next,months:'3',sales:'5000001'})).status,400);
    pass('标准版含上限选档，第二月跨档后扣前期已出账；未到期、本日到期及审核中的账单均不催');
    await contract('b','QA-独立合同','按月后付',{active:'200'});
    const standalone=(await ledger()).contracts.find(c=>c.code==='QA-独立合同');
    await draft(standalone.id,yesterday);await approve(standalone.id);
    const different=(await ledger()).contracts;
    assert.equal(different.find(c=>c.id===standalone.id).overdue,20000);
    assert.equal(different.find(c=>c.id===b.id).balance,90000);
    pass('同一单位另一合同应催 200 元，原合同的 900 元不被串用');
    const denied=await api(lin,'/api/fee-payment',repeat);assert.equal(denied.status,403);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    const result={testedAt:new Date().toISOString(),mode:retain?'本机测试群保留虚构记录，三个独立浏览器会话':'临时隔离数据库，三个独立浏览器会话，虚构业务',checks:passed,
      month:(await api(zhou,'/api/month-service?period='+month)).body.units.find(u=>u.id==='a').plan,
      snapshotBeforeFinalPayment:one.contracts.map(c=>({unit:c.unit,code:c.code,balance:c.balance,overdue:c.overdue,renewal:c.renewal})),
      finalB:row.bills[0].allocations,externalRequests:external.length};
    await fs.writeFile(path.join(evidence,'checks.json'),JSON.stringify(result,null,2)+'\n');
  }finally{
    if(chrome)await chrome.close();
    if(server)server.kill();await fs.rm(tmp,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
