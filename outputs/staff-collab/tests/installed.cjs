'use strict';
const {chromium}=require('playwright');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const origin='http://127.0.0.1:18848',out=path.join(__dirname,'../evidence/installed');
(async()=>{
  const health=await (await fetch(origin+'/api/health')).json();
  assert.ok(health.demo&&health.localGroupTest&&health.module==='yifang-staff-collab-v1');
  await fs.mkdir(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',headless:true}),outside=[],errors=[];
  try{
    async function login(user){
      const ctx=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1370,height:930}});
      await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outside.push(r.request().url());return r.abort()});
      const p=await ctx.newPage();
      p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5000);
      await p.goto(origin+'/login');await p.locator('[data-user="'+user+'"]').click();await p.getByRole('button',{name:'登录工作台'}).click();await p.locator('#metrics .metric').first().waitFor();return p;
    }
    const [helper,supervisor,gm]=await Promise.all(['lin','zhou','liu'].map(login));
    const read=async(p,url)=>{const r=await p.request.get(origin+url);assert.equal(r.status(),200);return r.json()};
    const ds=await read(supervisor,'/api/documents');
    assert.deepEqual(ds.map(d=>d.name).sort(),['YF-QA-A-01.pdf','YF-QA-B-02.pdf']);
    assert.ok(ds.every(d=>d.status==='已归档'&&d.confirmed_by==='chen'));
    const period=ds[0].period;
    const load=async()=> (await read(supervisor,'/api/month-service?period='+period)).units.find(u=>u.id==='a').plan;
    let plan=await load();assert.equal(plan.owner,'lin');assert.equal(plan.reviewer,'chen');
    assert.ok(['已签收','已交付'].includes(plan.stage)); // Historical isolated shipment.
    assert.ok(plan.deliveries.length>0);
    await supervisor.goto(origin+'/intake#home');await supervisor.locator('[data-company="b"]').getByText('尚缺 1 项').waitFor();
    await supervisor.locator('[data-company="a"]').getByText('尚缺 2 项').waitFor();
    await supervisor.screenshot({path:path.join(out,'overview.png')});
    await supervisor.goto(origin+'/intake#docs');await supervisor.locator('[data-tab="已归档"]').click();
    await supervisor.locator('.card').filter({hasText:'YF-QA-A-01.pdf'}).waitFor();await supervisor.screenshot({path:path.join(out,'archive.png')});
    await gm.goto(origin+'/intake#logs');await gm.locator('#nextAudit').click();await gm.locator('#prevAudit:enabled').waitFor();
    await gm.getByLabel('切换当前服务企业').selectOption('b');await gm.locator('#prevAudit:disabled').waitFor();
    assert.match(await gm.locator('#brandName').innerText(),/青禾咨询/);assert.ok(!(await gm.locator('#serviceBody').innerText()).includes('青禾商贸有限公司'));
    await gm.goto(origin+'/intake#risks');await gm.getByLabel('切换当前服务企业').selectOption('a');await gm.locator('[data-risk]').first().waitFor();
    await gm.screenshot({path:path.join(out,'risks.png')});
    const board=await read(gm,'/api/control-board'),job=(await read(gm,'/api/invoices'))[0];
    assert.equal(job.status,'已签收');assert.ok(board.risks.some(r=>r.kind==='暂估发票'&&r.status==='已解除'));
    const spec=await read(gm,'/api/special-jobs');assert.equal(spec.jobs.filter(j=>j.next==='已签收').length,4);
    const field=await read(gm,'/api/field-jobs');assert.equal(field.jobs.filter(j=>j.next==='已归档').length,3);
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    const counts={documents:ds.length,contracts:(await read(gm,'/api/fee-ledger')).contracts.length,field:field.jobs.length,special:spec.jobs.length,risks:board.risks.length,policy:(await read(gm,'/api/policy')).length,invoiceStatus:job.status,monthStatus:plan.stage,feedback:plan.feedback.length};
    await fs.writeFile(path.join(out,'checks.json'),JSON.stringify({at:new Date().toISOString(),period,counts,errors,outside},null,2));
    console.log('交付目录启动、留存样张、主管缺件、单位筛选、既有月报交付记录和录屏入口通过',counts);
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
