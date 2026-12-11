'use strict';
const fixture=require('./contract-helper.cjs');
const assert=require('node:assert/strict'), fs=require('node:fs/promises'), os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process'), {once}=require('node:events'),{randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'), evidence=path.join(root,'evidence','seven-repairs');
async function run(){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-seven-'));
  const server=spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',temp],{stdio:['ignore','pipe','inherit']});
  let browser;
  try{
    const origin=(await once(server.stdout,'data'))[0].toString().trim(),external=[],errors=[],checks=[];
    const keep=(name,observed)=>{checks.push({name,observed});console.log('通过',name)};
    await fs.mkdir(evidence,{recursive:true});
    const health=await(await fetch(origin+'/api/health')).json();assert.ok(health.demo&&health.localGroupTest);
    browser=await chromium.launch({channel:'chrome',headless:true});
    async function login(who){
      const c=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1280,height:900},serviceWorkers:'block'});
      await c.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();external.push(r.request().url());return r.abort()});
      await c.routeWebSocket('**/*',w=>{external.push('websocket');w.close()});
      const p=await c.newPage();p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(e.message));
      await p.goto(origin+'/intake');await p.locator('[data-user="'+who+'"]').click();
      await p.getByRole('button',{name:'登录工作台'}).click();await p.locator('#metrics .metric').first().waitFor();
      return p;
    }
    const [lin,chen,zhou,liu]=await Promise.all(['lin','chen','zhou','liu'].map(login));
    async function api(p,url,data,status=200){
      const res=await p.evaluate(async({url,data})=>{
        const response=await fetch(url,data?{method:'POST',headers:{'Content-Type':'application/json','X-Intake':'1'},body:JSON.stringify(data)}:{});
        return [response.status,await response.json()];
      },{url,data});
      assert.equal(res[0],status,url+' '+JSON.stringify(res[1]));return res[1];
    }
    const getLedger=()=>api(zhou,'/api/fee-ledger');
    const {today,nextMonth:next}=await getLedger(),month=today.slice(0,7);
    const shift=(ym,day)=>new Date(Date.parse(ym+'-01T12:00:00Z')+day*86400000).toISOString().slice(0,10);
    const prior=shift(month,-1).slice(0,7),startOlder=shift(prior,-1).slice(0,7),past=prior+'-10',future=next+'-28';
    async function page(p,h){const url=origin+'/intake#'+h;if(p.url()===url)await p.reload();else await p.goto(url);await p.locator('#employee').filter({hasText:/会计|经理/}).waitFor()}
    async function task(p,text){
      await page(p,'home');const row=p.locator('#taskBox .todo-row').filter({hasText:text});
      try{await row.getByRole('button',{name:'办理',exact:true}).click({timeout:11500});if(!p.url().endsWith('#docs')&&!String(text).endsWith('.pdf'))await p.locator('#detail[open]').waitFor()}catch(e){throw Error('找不到首页事项 '+text+' '+await p.locator('#overview').innerText()+' '+JSON.stringify(await api(p,'/api/tasks')),{cause:e})}
    }
    async function fill(p,data){
      const form=p.locator('#details form');
      for(const [name,value] of Object.entries(data)){
        const el=form.locator('[name="'+name+'"]');
        if(await el.evaluate(n=>n.tagName)==='SELECT')await el.selectOption(String(value));else await el.fill(String(value));
      }
    }
    async function save(p){
      await p.locator('#details form button[type=submit]').click();
      try{await p.locator('#detail').waitFor({state:'hidden',timeout:2700})}
      catch(err){throw Error('保存失败 '+await p.locator('#detail').innerText(),{cause:err})}
    }
    const board=async()=>(await api(zhou,'/api/overview?period='+month)).units;
    await page(lin,'docs');await lin.locator('#wecom').click();await lin.locator('[data-sample]').first().check();
    await lin.locator('[data-demo-import]').click();await lin.getByText(/待确认 1 份/).waitFor();
    const [doc]=await api(chen,'/api/documents');assert.deepEqual(doc.hints,['a']);
    await task(chen,doc.name);const card=chen.locator('[data-id="'+doc.id+'"]');
    await card.locator('[data-unit]').selectOption('b');await card.locator('[data-item]').selectOption({label:'服务合同'});
    await card.locator('[data-confirm]').click();await chen.locator('#notice').filter({hasText:'填写核对依据'}).waitFor();
    const bItem=Number(await card.locator('[data-item]').inputValue());
    await api(chen,'/api/confirm',{id:doc.id,unit:'b',period:month,item:bItem},400);
    await card.locator('[data-override]').fill('虚构归属说明，故意复现归错单位');await card.locator('[data-confirm]').click();
    await chen.locator('#notice').filter({hasText:/已归档/}).waitFor();await chen.locator('[data-tab=已归档]').click();
    await card.getByText('已归档',{exact:true}).waitFor();
    const beforeDoc=await board();
    const flags=units=>['a','b'].map(id=>units.find(u=>u.id===id).items.filter(i=>i.files.length).map(i=>i.label));
    assert.deepEqual(flags(beforeDoc),[[],['服务合同']]);
    await card.locator('[data-change]').click();await fill(chen,{target:'a'});
    await chen.locator('#details [name=item]').selectOption({label:'采购合同'});
    await fill(chen,{reason:'核验样张抬头，实际属于商贸'});await save(chen);
    const [req]=await api(zhou,'/api/changes');
    await api(chen,'/api/change-review',{id:req.id,decision:'批准',note:'申请人尝试自审'},403);
    assert.deepEqual(flags(await board()),flags(beforeDoc));
    await task(zhou,'复核资料更正');await fill(zhou,{decision:'批准',note:'比对两家单位与原件'});await save(zhou);
    assert.deepEqual(flags(await board()),[['采购合同'],[]]);
    await api(zhou,'/api/change-review',{id:req.id,decision:'批准',note:'重复点击'},400);
    const detail=await api(chen,'/api/documents/'+doc.id);
    assert.equal(detail.hash,doc.hash);assert.equal(detail.unit,'a');
    assert.ok(detail.events.some(e=>e.action.includes('归属更正')&&e.actor==='zhou'));
    keep('资料归属偏差提示、双人更正、两家缺件重算',{before:flags(beforeDoc),after:flags(await board()),history:detail.events});
    async function contract(unit,code,template,mode,start=prior){
      await fixture.upload(zhou,'/api/fee-contract',{scope:'隔离费率范围',unit,code,template,mode,start:start+'-01',active:'500',zero:'100',category:'代理记账（小规模纳税人）',discount:'100',forecast:'500'});
      const c=(await getLedger()).contracts.find(x=>x.code===code);await fixture.sign(liu,zhou,c,today);return c.id;
    }
    const a=await contract('a','QA-甲预存','固定计费','预存抵扣'), b=await contract('b','QA-乙后付','固定计费','按月后付');
    const standard=await contract('a','QA-标准','标准计费','按月后付');
    const ledgerRow=async id=>(await getLedger()).contracts.find(c=>c.id===id);
    async function issue(id,period,due,activity='有经营业务'){
      await api(lin,'/api/fee-draft',{contract:id,activity,period,due,proof:'隔离月度业务数据'});
      const bill=(await ledgerRow(id)).bills[0];
      await api(liu,'/api/fee-review',{bill:bill.id,decision:'批准',proof:'核对测试合同'});return bill.id;
    }
    await issue(a,month,past);await issue(b,month,past);
    await api(liu,'/api/fee-payment',{contract:a,ref:'QA-误归流水',amount:'500',from:month,to:month});
    assert.equal((await ledgerRow(a)).overdue,0);assert.equal((await ledgerRow(b)).overdue,50000);
    await page(liu,'billing');const aBox=liu.locator('[data-account="'+a+'"]');
    await aBox.locator('[data-payment]').click();await fill(liu,{target:b,reason:'模拟错挂，应归乙合同'});await save(liu);
    const receipt=(await ledgerRow(a)).funds[0];
    const paymentReq=(await api(zhou,'/api/changes')).find(r=>r.kind==='收款');
    await api(liu,'/api/change-review',{id:paymentReq.id,decision:'批准',note:'同人'},400);
    await task(zhou,'复核收款更正');await fill(zhou,{decision:'退回',note:'请补充回单编号'});await save(zhou);
    assert.equal((await ledgerRow(a)).funds[0].id,receipt.id);
    await page(liu,'billing');await aBox.locator('[data-payment]').click();
    await fill(liu,{target:b,reason:'虚构回单编号 QA-R01，属于乙合同'});await save(liu);
    await task(zhou,'复核收款更正');await fill(zhou,{decision:'批准',note:'已复核原合同与实际付款单位'});await save(zhou);
    const afterA=await ledgerRow(a),afterB=await ledgerRow(b);
    assert.equal(afterA.overdue,50000);assert.equal(afterB.overdue,0);
    assert.equal(afterA.funds.length,0);assert.equal(afterB.funds[0].id,receipt.id);assert.equal(afterB.funds[0].ref,receipt.ref);
    assert.equal(afterA.bills[0].allocations.length,0);assert.equal(afterB.bills[0].allocations[0].amount,50000);
    const change=(await api(zhou,'/api/changes')).find(r=>r.kind==='收款'&&r.status==='已批准');
    assert.equal(JSON.parse(change.reversal)[0].amount,50000);assert.equal(change.details.newAllocations[0].amount,50000);
    keep('已核销流水退回后重提、原合同冲回与目标合同重新抵扣',{originalRef:receipt.ref,originalPaymentId:receipt.id,sourceOverdue:afterA.overdue,targetOverdue:afterB.overdue,change});
    await issue(a,next,future);
    assert.match((await ledgerRow(a)).renewal,/500\.00/);
    const payNext=async(ref,amount)=>api(liu,'/api/fee-payment',{contract:a,ref,amount,from:next,to:next});
    await payNext('QA-下期先付','200');assert.match((await ledgerRow(a)).renewal,/300\.00/);
    await payNext('QA-下期尾款','300');assert.equal((await ledgerRow(a)).renewal,'');
    assert.equal((await ledgerRow(a)).overdue,50000);
    keep('下期部分结清和全部结清独立于本期欠款',{nextShortfalls:[500,300,0],currentOverdue:500});
    await issue(standard,prior,past,'零申报');
    const draft={contract:standard,activity:'有经营业务',period:month,due:future,sales:'10000',proof:'虚构开票底稿'};
    await api(lin,'/api/fee-draft',{...draft,months:'2',monthReason:'多计零申报测试'},400);
    await page(lin,'billing');await lin.locator('[data-account="'+standard+'"] [data-draft]').click();
    await fill(lin,{period:month,due:future,sales:'10000',proof:'测试累计开票额 1 万元'});
    await lin.waitForFunction(()=>document.querySelector('[name=months]').value==='1');
    await save(lin);await task(liu,'复核收费账单 · QA-标准');
    const billText=await liu.locator('#details').innerText();
    for(const token of ['10,000.00','6,000','50 万元',prior,month,'500.00'])assert.ok(billText.replace('6000','6,000').includes(token),token+' '+billText);
    await liu.locator('#detail').screenshot({path:path.join(evidence,'fee-review.png')});
    await fill(liu,{decision:'批准',proof:'零申报另记，本月仅按档一个月'});await save(liu);assert.equal((await ledgerRow(standard)).bills[0].amount,50000);
    const older=await contract('b','QA-补录合同','标准计费','按月后付',startOlder);
    await api(lin,'/api/fee-draft',{...draft,contract:older,months:'2'},400);
    await api(lin,'/api/fee-draft',{...draft,contract:older,months:'2',monthReason:'补录以前一个已服务月份'});
    assert.equal(JSON.parse((await ledgerRow(older)).bills[0].inputs).monthReason,'补录以前一个已服务月份');
    keep('已确认零申报不重复计费、合理调整须留依据',{zeroMonth:prior,businessMonth:month,monthlyCharge:500,review:billText});
    const putMonth=(p,unit,version,action,fields={},status=200)=>api(p,'/api/month-service',{unit,period:month,action,version,...fields},status);
    await putMonth(zhou,'a',0,'安排',{owner:'lin',reviewer:'liu',due:future,proof:'隔离排班'});
    await task(lin,'月度办理');await fill(lin,{action:'提交复核',proof:'测试底稿已备'});await save(lin);
    assert.ok((await api(liu,'/api/tasks')).some(t=>t.kind==='month'&&t.unit==='a'));
    await page(zhou,'monthly');await zhou.locator('#serviceBody [data-month-unit=a]').click();
    await fill(zhou,{action:'改派',reviewer:'zhou',proof:'原复核员调班'});await save(zhou);
    assert.ok(!(await api(liu,'/api/tasks')).some(t=>t.kind==='month'&&t.unit==='a'));
    await putMonth(chen,'a',3,'通过复核',{proof:'已改派'},403);
    await task(zhou,'月度复核');await fill(zhou,{action:'通过复核',proof:'测试复核通过'});await save(zhou);
    await putMonth(zhou,'b',0,'安排',{owner:'chen',reviewer:'zhou',due:future,proof:'排班'});
    await putMonth(chen,'b',1,'提交复核',{proof:'本次是主办提交'});
    await putMonth(zhou,'b',2,'改派',{owner:'lin',reviewer:'chen',due:future,proof:'尝试让实际提交人复核'},400);
    const job=randomUUID();await api(lin,'/api/invoices',{id:job,room:doc.room,unit:'b',owner:'chen',source:'虚构消息',buyer:'隔离买方',amount:'100',description:'流程验证'});
    await api(chen,'/api/invoice-step',{id:job,version:1,action:'补件',note:'需要合同'});
    await page(lin,'home');await lin.locator('#taskBox').getByText(/开票待补资料/).waitFor();
    await lin.locator('#taskBox').screenshot({path:path.join(evidence,'my-tasks.png')});
    await task(lin,'开票待补资料');await fill(lin,{note:'已补模拟合同'});await save(lin);
    assert.equal((await api(lin,'/api/invoices'))[0].status,'待核对');
    keep('四种业务从首页直接办理，主管改派即时生效且阻止提交人自审',{leadAfterTransfer:await api(liu,'/api/tasks'),managerAfterTransfer:await api(zhou,'/api/tasks')});
    const sent=today+'T00:00',base={kind:'阶段性交付',report:'阶段报告 QA-M',recipient:'虚构收件人',sent,evidence:'已发',explanation:'仅交目前已核验部分',reportDoc:doc.id};
    await putMonth(lin,'a',4,'登记申报回执',{filed:sent,receipt:'虚构申报号',proof:'隔离企微发送凭据'});
    await putMonth(lin,'a',5,'登记交付',base,400);
    await putMonth(lin,'a',5,'登记交付',{...base,evidence:'发送位置 QA-01',explanation:''},400);
    await page(lin,'monthly');await lin.locator('#serviceBody [data-month-unit=a]').click();
    await fill(lin,{action:'阶段性资料交接',reportDoc:doc.id,recipient:base.recipient,sent,evidence:'模拟发送记录 QA-01',explanation:'本次仅转交采购原件'});await save(lin);
    const plan=async()=>(await board()).find(u=>u.id==='a').plan;
    assert.equal((await plan()).stage,'待交付');assert.equal((await plan()).deliveries[0].report_doc,doc.id);
    await require('./report-helper.cjs')(origin,chen,zhou,lin,'a',month,'发送记录 QA-02');
    const final=(await plan()).deliveries[1];assert.equal((await plan()).stage,'已交付');assert.equal(final.ack_time,null);
    await putMonth(lin,'a',7,'登记签收',{shipment:final.id,ackTime:sent},400);
    await page(lin,'monthly');await lin.locator('#serviceBody [data-month-unit=a]').click();
    await fill(lin,{action:'登记回访反馈',contact:'虚构客户甲',proof:'客户反馈测试记录'});await save(lin);
    const finished=await plan();assert.equal(finished.feedback[0].actor,'lin');assert.equal(finished.stage,'已交付');assert.equal(finished.deliveries[0].ack_time,null);assert.equal(finished.deliveries[1].ack_actor,null);
    keep('阶段资料交接和经审核月报的实际发送分别留痕',{stage:finished.stage,deliveries:finished.deliveries,events:finished.events});
    await zhou.setViewportSize({width:390,height:844});await page(zhou,'monthly');
    await zhou.locator('#serviceBody .monthly-grid tr').filter({has:zhou.locator('[data-month-unit=a]')}).getByText('已交付',{exact:true}).waitFor();
    const action=zhou.locator('#serviceBody [data-month-unit=a]');await action.scrollIntoViewIfNeeded();
    const mobile=await action.evaluate(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right,viewport:innerWidth,table:n.closest('.sheet-scroll').scrollWidth,available:n.closest('.sheet-scroll').clientWidth,pageWidth:document.documentElement.scrollWidth}));
    assert.equal(mobile.viewport,390);assert.ok(mobile.table<=mobile.available&&mobile.pageWidth<=390&&mobile.right<=390&&mobile.left>=0);
    await zhou.screenshot({path:path.join(evidence,'mobile-month.png')});await action.click();await zhou.locator('#details').getByText(/发送记录 QA-02/).first().waitFor();
    keep('390 像素浏览器直接打开单位办理详情',mobile);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    await fs.writeFile(path.join(evidence,'checks.json'),JSON.stringify({testedAt:new Date().toISOString(),mode:'本机隔离数据库与三个独立浏览器会话',checks,externalRequests:external,pageErrors:errors},null,2)+'\n');
  }finally{if(browser)await browser.close();server.kill();await once(server,'exit').catch(()=>{});await fs.rm(temp,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e);process.exitCode=1});

