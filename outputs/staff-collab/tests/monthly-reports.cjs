'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'evidence','monthly-reports');
async function run(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-monthly-reports-'));
  const server=spawn('python3',['-B','-u',path.join(root,'server.py'),'--local-group-test','--port','0','--data-dir',tmp]);
  server.stderr.pipe(process.stderr);let browser;
  try{
    const origin=(await once(server.stdout,'data'))[0].toString().trim();
    assert.equal((await(await fetch(origin+'/api/health')).json()).localGroupTest,true);
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const errors=[],external=[];
    async function login(user){
      const ctx=await browser.newContext({viewport:{width:1440,height:960},timezoneId:'Asia/Shanghai'});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(external.push(r.request().url()),r.abort()));
      const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(9000);
      await p.goto(origin+'/login');await p.locator('[data-user='+user+']').click();await p.locator('#loginForm button').click();await p.locator('#metrics .metric').first().waitFor();return p;
    }
    const [helper,maker,reviewer,gm]=await Promise.all(['lin','chen','zhou','liu'].map(login));
    async function request(p,url,obj,status=200){
      const res=obj?await p.request.post(origin+url,{headers:{'X-Intake':'1',Origin:origin},data:obj}):await p.request.get(origin+url);
      assert.equal(res.status(),status,url+' '+(res.ok()?'':await res.text()));return res;
    }
    const context=await(await request(maker,'/api/context')).json();assert.equal(context.role,'主办会计');assert.equal(context.canSupervise,false);
    await request(maker,'/api/fee-payment',{},403);
    const today=(await(await request(gm,'/api/fee-ledger')).json()).today,period=today.slice(0,7);
    const board=async(p)=>(await(await request(p,'/api/month-service?period='+period)).json()).units;
    const report=async()=>(await board(gm)).find(u=>u.id==='a').plan.reports[0];
    const scope={unit:'a',period};
    async function phase(person,v,action,p={},status=200){
      await request(person,'/api/month-service',{...scope,version:v,action,proof:'虚构测试依据',...p},status);
    }
    await phase(maker,0,'安排',{owner:'lin',reviewer:'zhou',due:today},403);
    await phase(reviewer,0,'安排',{owner:'lin',reviewer:'chen',due:today},400);
    await phase(reviewer,0,'安排',{owner:'lin',reviewer:'zhou',due:today});
    await phase(helper,1,'提交复核');await phase(reviewer,2,'通过复核');
    await phase(helper,3,'登记申报回执',{filed:today+'T00:00',receipt:'模拟申报回执 QA-F01'});
    const ids=[];
    for(const [unit,name] of [['a','YF-QA-A-01.pdf'],['b','YF-QA-B-02.pdf']]){
      const data=await fs.readFile(path.join(root,'tests','samples',name));
      const res=await helper.request.post(origin+'/api/import',{headers:{Origin:origin,'X-Intake':'1','X-File-Meta':encodeURIComponent(JSON.stringify({room:'qa-shared',period,name,source:'虚构样例',requestId:'test-report-'+unit}))},data});
      assert.equal(res.status(),200,await res.text());const doc=await res.json();ids.push(doc.id);
      await request(maker,'/api/confirm',{id:doc.id,unit,period});
    }
    const rr=(p,obj,status)=>request(p,'/api/monthly-reports',{...scope,...obj},status);
    await rr(helper,{action:'保存草稿',id:null,revision:0},403);
    await rr(maker,{action:'提交审核',id:null,revision:0,confirmed:true},400);
    const draft={services:'已完成账务复核与本期申报。本报告使用虚构演练数据。',revenue:'120000',cost:'72000',expenses:'21000',profit:'-800',tax:'1800',paid:'0',source:'隔离账表 QA-GL 与申报回执 QA-F01',
      risk:'个别采购单的签章页待补。\n仅供内部核对的候选风险。',advice:'请于下周五前补交签章页。\n仅供内部核对的备选建议。',followup:'请贵公司核对采购合同签章页。'};
    async function panel(p){
      await p.goto(origin+'/intake#monthly');await p.locator('#refreshService').click();
      await p.locator('#serviceBody [data-report-unit=a]').click();
    }
    async function fill(p,data){for(const [k,v] of Object.entries(data))await p.locator('#serviceForm [name='+k+']').fill(v)}
    async function submit(p){await p.locator('#serviceForm [type=submit]').click();await p.locator('#detail').waitFor({state:'hidden',timeout:60000})}
    await panel(maker);await maker.locator('#writeReport').click();
    await maker.getByText(/暂未触发风险提示/).waitFor();
    const seed={unit:'a',period,title:'采购核对演练',basis:'内部底稿 QA-ONLY',contract:'合同原件',fund:'付款回单',delivery:'入库单',invoice:'已到部分',payer:'对公',
      expected:'10000',received:'8000',due:today,difference:'120',wages:'10',insured:'8'};
    const entry=await(await request(maker,'/api/control-entry',seed)).json();
    await request(maker,'/api/control-entry',{...seed,unit:'b',title:'另一家公司的记录'});
    await request(maker,'/api/control-entry',{...seed,period:period==='2026-01'?'2025-12':'2026-01',title:'其他月份的记录'});
    const options='/api/report-risk-options?unit=a&period='+period;
    await request(helper,options,undefined,403);
    const signals=await(await request(maker,options)).json();
    assert.equal(signals.length,3);assert.ok(signals.every(x=>x.basis.includes(seed.title)));
    const checks=k=>maker.locator('[data-risk-check]').filter({has:maker.getByText(k,{exact:true})});
    await maker.getByRole('button',{name:'刷新识别结果'}).click();
    const riskCard=checks('暂估发票'),financeCard=checks('财务'),taxCard=checks('税务');
    await riskCard.getByLabel('提请复审',{exact:true}).check();
    await riskCard.locator('[data-risk-text]').fill('本月采购尚有 2,000 元待补票。');
    await financeCard.getByLabel('仅内部留痕',{exact:true}).check();
    await financeCard.locator('summary').click();await financeCard.locator('[data-note]').fill('内部凭据 INTERNAL-QA。');
    await fill(maker,draft);
    await maker.locator('[name=action]').selectOption('保存草稿');await submit(maker);
    await panel(maker);await maker.locator('#writeReport').click();assert.equal(await maker.locator('[name=revenue]').inputValue(),'120000');
    await financeCard.waitFor();assert.ok(await financeCard.getByLabel('仅内部留痕',{exact:true}).isChecked());
    await maker.locator('[name=confirmed]').check();await maker.locator('#serviceForm [type=submit]').click();
    await maker.locator('#serviceForm [role=alert]').filter({hasText:'逐项核对'}).waitFor();
    await taxCard.getByLabel('本期不适用',{exact:true}).check();
    await maker.locator('[name=confirmed]').check();await submit(maker);
    const v1=await report();assert.equal(v1.state,'待审核');
    assert.ok(v1.body.riskChecks.every(s=>s.checkedBy==='chen'&&s.checkedAt));
    await request(helper,'/api/monthly-reports/'+v1.id+'/pdf',undefined,400);
    await rr(maker,{id:v1.id,revision:v1.revision,action:'审核通过'},403);
    await request(maker,'/api/control-entry',{...seed,...entry,difference:'90'});
    await rr(reviewer,{id:v1.id,revision:v1.revision,action:'审核通过'},400);
    await phase(helper,4,'登记交付',{kind:'正式交付',report:'跳过审核'},400);
    await panel(reviewer);await reviewer.locator('[name=decision]').selectOption('退回补齐');
    await fill(reviewer,{note:'请核对净利润及调整项目。'});await submit(reviewer);
    await panel(maker);await maker.locator('#writeReport').click();await fill(maker,{profit:'18000'});
    await riskCard.waitFor();assert.equal(await riskCard.locator('input:checked').count(),0);
    for(const k of ['提请复审','仅内部留痕','本期不适用'])assert.equal(await riskCard.getByLabel(k,{exact:true}).count(),1);
    await riskCard.getByLabel('提请复审',{exact:true}).check();await financeCard.getByLabel('仅内部留痕',{exact:true}).check();
    await taxCard.getByLabel('本期不适用',{exact:true}).check();
    await riskCard.locator('[data-risk-text]').fill('本月采购尚有 2,000 元待补票。');
    await fs.mkdir(out,{recursive:true});await riskCard.screenshot({path:path.join(out,'maker-risk-options.png')});
    await maker.locator('[name=confirmed]').check();await submit(maker);
    const v2=await report();assert.equal(v2.edition,2);
    await rr(gm,{id:v2.id,revision:v2.revision,action:'审核通过',files:[ids[1]]},400);
    const tasks=await(await request(gm,'/api/tasks')).json();assert.ok(tasks.some(t=>t.kind==='report'));
    await panel(gm);
    assert.equal(await gm.locator('[data-include=risk]').count(),3);
    assert.match(await gm.locator('[data-include=risk]').first().locator('..').innerText(),/2,000 元待补票/);
    assert.ok(!(await gm.locator('#serviceForm').innerText()).includes('参保记录'));
    assert.equal(await gm.locator('[data-include]:checked').count(),0);
    for(const key of ['risk','advice','files'])await gm.locator('[data-include='+key+']').first().check();
    await fs.mkdir(out,{recursive:true});
    const download=gm.waitForEvent('download');await gm.locator('#previewReport').click();await (await download).saveAs(path.join(tmp,'preview.pdf'));
    await submit(gm);const approved=await report();assert.equal(approved.state,'已通过');assert.deepEqual(approved.attachments,['YF-QA-A-01.pdf']);
    await panel(helper);const selected=helper.locator('#details');
    async function downloadFile(label,name){const wait=helper.waitForEvent('download');await selected.getByRole('link',{name:label,exact:true}).click();await(await wait).saveAs(name)}
    await downloadFile('下载客户版 PDF',path.join(out,'monthly-report-sample.pdf'));
    const bundle=await(await request(helper,'/api/monthly-reports/'+v2.id+'/bundle')).body();assert.ok(bundle.includes(Buffer.from('YF-QA-A-01.pdf'))&&!bundle.includes(Buffer.from('YF-QA-B-02.pdf')));
    const internal=await(await request(maker,'/api/monthly-reports/'+v2.id+'/word')).body();await fs.writeFile(path.join(tmp,'internal.docx'),internal);
    await rr(maker,{id:v2.id,revision:approved.revision,action:'登记企微发送'},403);
    const time=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date()).replace(' ','T');
    await helper.locator('#sendReport').click();await fill(helper,{sent:time,recipient:'虚构单位联络人',evidence:'隔离模拟发送记录 QA-DEL，无外部消息'});await submit(helper);
    await phase(helper,5,'登记签收',{ackTime:time},400);
    const m=(await board(gm)).find(u=>u.id==='a').plan;
    assert.equal(m.stage,'已交付');assert.equal(m.reports[0].state,'已发送');assert.equal(m.deliveries[0].actor,'lin');assert.equal(m.deliveries[0].ack_time,null);
    assert.equal((await(await request(helper,'/api/tasks')).json()).filter(t=>t.kind==='report'||/月度签收/.test(t.label)).length,0);
    await panel(helper);assert.ok(!(await helper.locator('#details').innerText()).includes('签收'));
    const sent=await report();await rr(maker,{...draft,id:sent.id,revision:sent.revision,riskChecks:sent.body.riskChecks,action:'提交审核',confirmed:true});
    const v3=await report();await rr(reviewer,{id:v3.id,revision:v3.revision,action:'审核通过'});
    assert.deepEqual((await report()).selectedRisk,[]);
    const fixed=await(await request(helper,'/api/monthly-reports/'+v2.id+'/pdf')).body();assert.deepEqual(fixed,await fs.readFile(path.join(out,'monthly-report-sample.pdf')));
    await fs.writeFile(path.join(out,'checks.json'),JSON.stringify({date:today,roles:['许会计 · 辅助会计','宋会计 · 主办会计','顾会计 · 主管会计','陆经理 · 总经理'],returns:1,approvedBy:['总经理','主管会计'],editions:3,completed:'实际发送登记',externalRequests:external,pageErrors:errors},null,2));
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('通过：四岗权限、草稿、退回、双审核角色、附件隔离、逐项勾选、PDF、版本、发送登记、无签收待办。');
  }finally{if(browser)await browser.close();server.kill();await fs.rm(tmp,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e);process.exitCode=1});
