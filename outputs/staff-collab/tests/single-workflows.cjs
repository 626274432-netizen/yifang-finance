// Run with a local Playwright installation (NODE_PATH) and Chrome (QA_CHROME).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const root=path.resolve(__dirname,'..');
const {spawn}=require('node:child_process'),{once}=require('node:events'),os=require('node:os');
let server,temp;
const dest = path.join(root,'evidence','single-workflows');
let origin;
const runDate = '2026-11-25T10:00:00+08:00';
const results = [];
const mime = {'.html':'text/html', '.js':'application/javascript', '.css':'text/css'};
let browser;

async function scenario(id, title, run) {
  const context = await browser.newContext({viewport:{width:1440,height:980}, deviceScaleFactor:1,
    locale:'zh-CN', timezoneId:'Asia/Shanghai', serviceWorkers:'block', offline:false, acceptDownloads:false});
  const result = {id,title,steps:[],blocked:[],errors:[]};
  results.push(result);
  await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin)return route.continue();
    result.blocked.push(req.method()+' '+url.origin+url.pathname);
    await route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', ws=>{result.blocked.push('WebSocket');ws.close()});
  const page=await context.newPage();
  page.setDefaultTimeout(2500);
  page.on('pageerror',err=>result.errors.push(err.message));
  const form=page.locator('#form');
  const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('yf-service-suite-v2')));
  const step=s=>result.steps.push(s);
  const click=async(cmd,id)=>{
    const scope=await page.locator('#modal').isVisible() ? form : page;
    const buttons=scope.locator('[data-cmd="'+cmd+'"]'+(id==null?'':'[data-id="'+id+'"]')).filter({visible:true});
    await buttons.first().click();
  };
  let active='risks';
  const nav=async name=>{active=name;const u=origin+'/suite/suite.html'+(name==='docs'?'?ledger=1':'')+'#'+name;if(page.url()===u)await page.reload();else await page.goto(u);await page.locator('#content').getByRole('heading').first().waitFor()};
  async function identity(id){
    const r=await context.request.post(origin+'/api/login',{headers:{Origin:origin,'X-Intake':'1'},data:{user:id,password:id+'-demo'}});
    assert.equal(r.status(),200);
  }
  const role=async index=>{await identity(['lin','chen','chen','zhou','liu','chen'][index]);await nav(active)};
  const unit=async id=>page.locator('#unitFilter').selectOption(id);
  const close=async()=>page.locator('#close').click();
  const fill=async values=>{
    for(const [name,value] of Object.entries(values)){
      const el=form.locator('[name="'+name+'"]');
      if(typeof value==='object')await el.setInputFiles(value);
      else if(await el.evaluate(node=>node.tagName)==='SELECT')await el.selectOption(value);
      else await el.fill(value);
    }
  };
  const save=async (values={},error)=>{
    await fill(values);
    await form.locator('button[type=submit]').click();
    if(error){
      await page.waitForFunction(()=>Boolean(document.querySelector('#error')?.textContent));
      assert.match(await form.locator('#error').innerText(), error);
    }else{
      try{await page.locator('#modal').waitFor({state:'hidden',timeout:1500})}
      catch{throw new Error('保存没有结束：'+await form.locator('#error').innerText()+' / '+await form.locator(':invalid').evaluateAll(n=>n.map(x=>x.name).join(',')))}
    }
  };
  const file=(name,body)=>({name,mimeType:'text/plain',buffer:Buffer.from(body)});
  const shot=async suffix=>{
    const image=id+(suffix?'-'+suffix:'')+'.png';
    await page.screenshot({path:path.join(dest,image)});
    (result.images??=[]).push(image);
  };
  try{
    await page.clock.setFixedTime(new Date(runDate));
    await identity('lin');await nav(active);
    const watermark=async()=>page.addStyleTag({content:'body::after {content:"隔离测试 · 虚构数据 · 历史日期边界情景";position:fixed;bottom:0;right:0;background:#173e36;color:white;padding:5px 12px;font-size:12px;z-index:9999;pointer-events:none}'});
    await watermark();
    await run({page,form,state,step,click,nav,role,unit,close,fill,save,file,shot,watermark});
    assert.deepEqual(result.errors,[]);assert.deepEqual(result.blocked,[]);
    await shot();
    const data=await state();
    result.log=data.logs.map(l=>({time:l.time,actor:l.actor,text:l.text})).reverse();
    result.status='通过';
  }catch(err){result.status='未通过';result.reason=String(err.message).slice(0,750);await shot('diagnostic')}
  finally{await context.close()}
  console.log(id,result.status,title,result.reason||'');
}

async function run() {
  await fs.mkdir(dest,{recursive:true});
  temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-legacy-'));server=spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',temp]);
  origin=(await once(server.stdout,'data'))[0].toString().trim();assert.ok((await(await fetch(origin+'/api/health')).json()).localGroupTest);
  browser=await chromium.launch({executablePath:process.env.QA_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args:['--no-proxy-server','--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  await scenario('intake','同群两家单位的收件、认领和查重',async({nav,click,save,state,file,step,page,unit})=>{
    await nav('docs');
    const name='QA-交接.txt', body='演练，非凭证。青禾商贸有限公司及青禾咨询有限公司。';
    async function submit(){await click('groupdoc');await save({unit:'',sender:'演练联系人',period:'2026-10',attachment:file(name,body)})}
    await submit();
    let doc=(await state()).docs[0];
    assert.equal(doc.status,'待认领');assert.equal(doc.unit,'');step('一份资料含两家单位全称，进入共享待认领队列。');
    await click('docstep',doc.id);await save({unit:'1',proof:'演练交接清册第1条'});assert.equal((await state()).docs[0].unit,'1');
    await click('docstep',doc.id);await save({proof:'演练原件核验'});
    await click('docstep',doc.id);await save({proof:'演练双方签收'});assert.equal((await state()).docs[0].status,'已归档');
    await unit('');await submit();const copy=(await state()).docs[0];
    await click('docstep',copy.id);await save({unit:'1',proof:'认领到同单位同期间'});
    const repeat=(await state()).docs[0];assert.equal(repeat.status,'重复交接');assert.equal(repeat.origin,doc.id);
    await unit('2');assert.equal(await page.getByText(name,{exact:true}).count(),0);await unit('1');
    step('人工确认第一家、核验并归档；相同文件再次认领后指向原件；第二家列表看不到该资料。');
  });
  await scenario('invoice','委托开票从缺合同到客户签收',async({nav,role,click,save,state,step,close})=>{
    await nav('jobs');await click('wechatInvoice');
    await save({unit:'1',sender:'演练联系人',buyer:'验收样例买方',detail:'测试服务，无真实交易',amount:'100',contractState:'待补合同'});
    let job=(await state()).jobs[0], id=job.id;assert.equal(job.wechatInvoice.status,'待补资料');
    await role(1);await click('jobstep',id);await save({proof:'演练核验'},/归档位置/);
    await save({contractRef:'QA-交易合同-01'});assert.equal((await state()).jobs[0].wechatInvoice.status,'待受理');
    step('缺交易合同先挂起；缺依据无法补回，录入模拟合同位置后才转待受理。');
    await click('jobstep',id);await save({step:'受理委托',proof:'演练委托依据 QA-WT'});
    await click('jobstep',id);await save({step:'登记已开票',proof:'模拟回执'},/正式发票号码/);
    await save({number:'QA-非真实票号',archiveRef:'演练档案-01'});
    for(const [action,proof] of [['登记企微已发送','模拟交付记录'],['登记客户已确认','模拟签收记录']]){
      await click('jobstep',id);await save({step:action,proof});
    }
    job=(await state()).jobs[0];assert.equal(job.stage,4);assert.equal(job.wechatInvoice.status,'客户已确认');
    step('已开票登记要求票号和原件位置；模拟交付与模拟签收分别留痕。');
    await click('jobstep',id);
  });
  await scenario('prepay','预收抵扣、跨单位余额与欠费提醒',async({nav,role,unit,click,save,state,step,page,close})=>{
    await nav('fees');const code='QA-预存合同';
    for(const owner of ['1','2']){
      await click('rate');await save({unit:owner,code,start:'2026-11-01',tiers:'0=3600',settlement:'预存余额抵扣',partial:'按整月',forecast:'300'});
    }
    for(const [owner,ref,amount] of [['2','QA-B','500'],['1','QA-A','400']]){
      await click('receipt');await save({unit:owner,payer:'虚构付款人',ref,amount,kind:'预存服务费',contract:code,from:'2026-11',to:'2026-12'});
    }
    await click('fee');await save({profile:'1|'+code,end:'2026-11-25',sales:'0',due:'2026-11-24',proof:'演练费率表'});
    const draft=(await state()).feeDrafts[0];assert.equal(draft.amount,30000);
    await click('auditFee',draft.id);await save({reason:'尝试本人复核'},/不同/);await close();
    await role(1);await click('auditFee',draft.id);await save({reason:'第二人已复核测试公式'});
    const s=await state(), bill=s.fees.find(f=>f.contract===code);
    assert.equal(bill.paid,30000);assert.equal(s.receipts.find(r=>r.ref==='QA-A').left,10000);assert.equal(s.receipts.find(r=>r.ref==='QA-B').left,50000);
    assert(!s.risks.some(r=>r.source===bill.id&&r.active));assert(!s.reports.some(r=>r.source===bill.id));
    assert.match(await page.locator('#content').innerText(),/预计差.*200\.00/);
    step('两家使用同一合同号。甲预存400元、乙预存500元，甲的300元账单由第二人批准后只抵甲款。');
    step('甲余额100元，下期预计差200元，页面提醒续费；没有为已结清账单出具缴费通知或欠费风险。');
  });
  await scenario('settled','后付账单催缴与结清撤警',async({nav,click,role,save,state,step,form})=>{
    await nav('fees');const code='QA-后付合同';
    await click('rate');await save({unit:'1',code,start:'2026-11-01',tiers:'0=36000',settlement:'按期后付',partial:'按整月'});
    await click('fee');await save({profile:'1|'+code,end:'2026-11-10',sales:'0',due:'2026-11-11',proof:'演练计费清单'});
    const draft=(await state()).feeDrafts[0];await role(1);await click('auditFee',draft.id);await save({reason:'模拟应收经第二人核准'});
    let s=await state();const bill=s.fees.find(f=>f.contract===code),risk=s.risks.find(r=>r.source===bill.id&&r.kind==='费用');
    const alert=s.reports.find(r=>r.type==='欠费预警草稿'&&r.source===risk.id),notice=s.reports.find(r=>r.type==='缴费通知书'&&r.source===bill.id);
    assert.equal(bill.amount,300000);assert(alert&&notice&&risk.active);step('3000元后付账单逾期，生成缴费通知和待核对的预警草稿。');
    await click('receipt');await save({unit:'1',payer:'演练付款人',ref:'QA-到账-已结清',amount:'3000',contract:code});
    await click('allocate',bill.id);await save({amount:'3000',proof:'演练同单位同期间流水'});
    s=await state();assert.equal(s.fees.find(f=>f.id===bill.id).paid,300000);assert(!s.risks.find(r=>r.id===risk.id).active);
    assert.equal(s.reports.find(r=>r.id===alert.id).status,'已失效');await click('report',notice.id);
    if(await form.locator('button[type=submit]:visible').count()){
      await save({target:'演练旧通知核验'},/已结清/);
      throw new Error('账单已结清，旧通知仍显示交付按钮；尝试登记时已被拦截。');
    }
    assert.match(await form.innerText(),/已失效|已结清/);
    step('到账核销后欠费风险关闭，旧预警草稿失效，原缴费通知无法登记交付。');
  });
  await scenario('refund','未用余额退费、分次办理和重复流水拦截',async({nav,click,role,save,state,step})=>{
    await nav('fees');await click('refund','p1');await save({amount:'300',reason:'演练合同调整'});
    const id=(await state()).office.find(o=>o.fund==='p1').id;await nav('office');await role(4);
    await click('offstep',id);await save({decision:'批准待退',proof:'模拟审批依据'});
    let s=await state(),fund=s.receipts.find(r=>r.id==='p1');assert.equal(fund.left,330000);assert.equal(fund.reservedRefund,30000);
    await role(5);await click('offstep',id);await save({result:'实际已退款',amount:'100',proof:'QA-退款凭证1'});
    assert.equal((await state()).office.find(o=>o.id===id).status,'部分已退');await click('offstep',id);
    await save({result:'实际已退款',amount:'200',proof:'QA-退款凭证1'},/已经登记/);await save({proof:'QA-退款凭证2'});
    s=await state();fund=s.receipts.find(r=>r.id==='p1');const application=s.office.find(o=>o.id===id);
    assert.equal(fund.reservedRefund,0);assert.equal(fund.refunded,30000);assert.equal(fund.left,330000);assert.equal(application.pending,0);
    assert.equal(application.status,'已退款');assert.deepEqual(application.refundPayments.map(p=>p.amount),[10000,20000]);
    step('3600元余额，批准退300元后可用3300元。出纳分100和200元登记，重复凭证号被拦截，实退共300元。');
    await click('offstep',id);
  });
  await scenario('estimate','暂估到票差额、逾期升级和关闭',async({nav,click,save,state,step,page})=>{
    await nav('flows');await click('flow','t1');await save({invoiced:'8000',invoice:'QA-部分补票',notes:'演练部分到票'});
    let s=await state(), r=s.risks.find(x=>x.source==='t1'&&x.kind==='暂估发票');assert(r.active);assert.equal(r.owner,s.units[0].lead);assert.match(r.why,/2,000\.00/);
    step('应匹配10000元，累计到票8000元，逾期差额2000元转主办跟进。');
    await click('flow','t1');await save({invoiced:'10000',invoice:'QA-全部补票',notes:'演练全部补齐'});
    s=await state();r=s.risks.find(x=>x.source==='t1'&&x.kind==='暂估发票');assert(!r.active&&r.autoClosed&&r.status==='已关闭');
    assert(s.flows.find(x=>x.id==='t1').versions.length>=2);assert(s.risks.some(x=>x.source==='t1'&&x.kind==='涉税交易'&&x.active));
    step('到票补齐后金额提醒关闭，历史版本保留；另一项代付疑点仍需核查。');await nav('risks');await click('review',r.id);
  });
  await scenario('risk','系统初审、独立复核与书面风险报告',async({nav,click,save,state,role,close,step})=>{
    await nav('risks');await click('scan');
    const s=await state();assert.equal(new Set(s.risks.filter(r=>r.active).map(r=>r.kind)).size,5);
    const r=s.risks.find(x=>x.source==='f1'&&x.kind==='费用');await click('review',r.id);
    await save({qc0:'与依据相符',qc1:'与依据相符',qc2:'与依据相符',check:'确认疑点，提交复核',proof:'演练余额2500元与约定日期相符'});
    await click('review',r.id);await save({result:'确认并出具结果',proof:'本人重复复核'},/不同于/);await close();
    await role(3);await click('review',r.id);await save({result:'确认并出具结果',proof:'质控复核演练依据'});
    await click('review',r.id);await save({advice:'演练建议：核对欠费及下次跟进日'});
    const report=(await state()).reports.find(x=>x.source===r.id&&x.type==='欠费预警报告');
    assert(report);assert.match(report.body,/质控复核演练依据/);await click('report',report.id);
    step('五类初审风险均有演示命中；欠费2500元的事项须第二人复核，才出具带核对依据的预警报告。');
  });
  await scenario('monthly','分税种申报、征期成本与月度报告交付',async({nav,click,save,state,role,step,close,file})=>{
    await nav('months');await click('csvmonth');
    await save({attachment:file('演练月报.csv','单位,期间,收入,成本,申报截止日,税种\n青禾商贸有限公司,2026-10,10000,8000,2026-11-20,演练税种甲、演练税种乙')});
    let m=(await state()).months.find(x=>x.period==='2026-10');const id=m.id;
    await role(1);await click('monthstep',id);await save({proof:'独立复核演练数据'});
    await click('costreport',id);await save({proof:'演练成本由材料和人工构成'});
    const cost=(await state()).reports.find(x=>x.source===id&&x.type==='征期成本报告');assert(cost&&cost.status==='正文待复核');assert.match(cost.body,/8,000\.00/);
    for(const [i,tax] of m.taxItems.entries()){
      await click('taxDetails',id);await click('taxAction',id+'|'+tax.id);
      await save({date:i?'2026-11-20':'2026-11-19',proof:'QA-回执-'+i});
      if(!i)assert.equal((await state()).months.find(x=>x.id===id).stage,3);
    }
    for(const t of m.taxItems){
      await click('taxDetails',id);await click('taxAction',id+'|'+t.id);await save({pay:'无应缴税款',proof:'演练缴款核对'});
    }
    m=(await state()).months.find(x=>x.id===id);assert.equal(m.follow,'2026-11-24');assert.equal(m.stage,5);
    step('分税种记录两个回执；末项周五11月20日完成，交付期推到周二11月24日。征期成本报告列示8000元。');
    await click('monthstep',id);await save({report:'演练说明：月度收入与成本已核对',target:'模拟接收人'});
    let doc=(await state()).reports.find(x=>x.type==='财税说明'&&x.source===id);
    await role(3);await click('report',doc.id);await save({decision:'通过',reason:'测试版正文核对'});
    await click('report',doc.id);await save({target:'演练发送凭据'});await click('report',doc.id);await save({target:'演练客户签收'});
    assert.equal((await state()).reports.find(x=>x.id===doc.id).status,'客户已确认');
    step('月度说明经独立复核后登记模拟交付，再单独登记客户确认。');await click('report',doc.id);
  });
  await scenario('services','四项专项服务建单与重复单拦截',async({nav,click,save,state,step,close,unit})=>{
    await unit('1');await nav('jobs');
    for(const kind of ['intake','payroll','income','annual']){
      await click('newService',kind+'|1');
      const fields={period:['income','annual'].includes(kind)?'2025':'2026-10',basis:'QA-专项委托',target:'演练接收人',due:'2026-11-30'};
      await save(fields);
      await click('newService',kind+'|1');await save(fields,/已有此项工单/);await close();
    }
    const jobs=(await state()).jobs.filter(x=>x.service);assert.equal(jobs.length,4);
    for(const job of jobs)assert(job.unit==='1'&&job.owner!==job.service.reviewer);
    step('新户接账、工资个税社保、年度汇算、市场监管年报各建1单。同主体、同期间重复提交均被拦截。');
  });
  await scenario('contract','未签约单位与已签约单位的专项服务范围',async({nav,click,save,state,step,form,unit,close,page})=>{
    await nav('clients');await click('client');
    await save({name:'QA-尚未签约样例',contact:'演练人员',industry:'演练行业',risk:'演练风险告知'});
    const u=(await state()).units.find(x=>x.name==='QA-尚未签约样例');assert.equal(u.stage,0);
    await unit('');await nav('jobs');await click('newService','intake|');
    const offered=await form.locator('select[name=unit] option').allTextContents();
    assert(!offered.includes(u.name),'未签约的演练单位出现在要求签约分组的专项工单选项中');
    assert(offered.includes('青禾商贸有限公司'));step('新建接洽阶段单位后，专项服务仅列出已签约且已分组的单位。');
  });
  await scenario('industry','行业备查、工资参保差异及催收停服申请',async({nav,click,save,state,step,close} )=>{
    await nav('flows');
    for(const [k,detail] of [['商贸：库存收发及换算','虚构入库 20 件，出库 8 件'],['制造：物料 / 包装领用','虚构批次领用 10 套，附领用单'],['建筑：决算与质保金','虚构决算及质保金退还期限'],['服务：成果及验收','虚构客户验收清单']]){
      await click('industry');await save({unit:'1',kind:k,name:'QA-'+k,detail,evidence:'虚构入库或履约凭据',due:'2026-12-01'});
    }
    assert.equal((await state()).jobs.filter(x=>x.type==='行业佐证'&&x.name.startsWith('QA-')).length,4);
    await click('payroll');await save({unit:'1',period:'2026-11',wage:'10',insured:'8',proof:'虚构名单核对清册'});
    assert.ok((await state()).risks.some(x=>x.manual&&x.why.includes('工资 10 人')));
    await nav('fees');await click('collection','f1');await save({op:'申请停服复核',proof:'缺催收记录'},/先记录/);await close();
    await click('collection','f1');await save({op:'登记催缴',proof:'虚构到期通知及沟通记录'});
    await click('collection','f1');await save({op:'申请停服复核',proof:'虚构合同条款及催收依据'});
    assert.ok((await state()).office.some(x=>x.type==='停服复核'&&x.status==='待审批'));
    step('四种行业分别留存履约及成本依据，工资参保人数差异进入风险核对，记录催缴后可申请停服复核。');
  });
  await scenario('policy','政策登记、复核和按适用地区分派',async({nav,click,save,state,role,step,close})=>{
    await nav('policy');await click('policy');await save({name:'虚构验收政策（无效）',no:'QA-001',url:'https://example.gov.cn/sample',region:'内蒙古',change:'仅验证模拟分派'});
    const item=(await state()).policy[0];await click('polstep',item.id);await save({},/其他/);await close();await role(3);
    await click('polstep',item.id);await save({});
    const jobs=(await state()).jobs.filter(j=>j.name===item.name);
    assert.deepEqual(jobs.map(j=>j.unit).sort(),['1','2']);assert.equal((await state()).policy[0].status,'已分派');
    step('手工录入虚构政策并限制地区；作者不能自审，其他复核岗位审核后为两家匹配的演示单位分别建立工单。没有访问样例网址。');
  });
}

run().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{
  if(browser)await browser.close();if(server){server.kill();await once(server,'exit')}if(temp)await fs.rm(temp,{recursive:true,force:true});
  await fs.writeFile(path.join(dest,'results.json'),JSON.stringify({businessClock:runDate,actualRun:new Date().toISOString(),results},null,2));
  if(results.some(r=>r.status!=='通过'))process.exitCode=1;
});
