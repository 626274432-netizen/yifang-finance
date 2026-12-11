'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises');

module.exports=async({aux,lead,gm,go,api,fill,save,pass,today,period,origin,contract,evidence})=>{
  const get=(p,path)=>api(p,path);
  const prev=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10);
  await go(aux,'docs');await aux.waitForFunction(()=>document.getElementById('room').value==='qa-shared');await aux.locator('#wecom').click();
  await aux.locator('[data-sample]').nth(1).waitFor();
  for(const box of await aux.locator('[data-sample]').all())await box.check();
  await aux.locator('[data-demo-import]').click();await aux.locator('#notice').filter({hasText:/待确认 2 份/}).waitFor({timeout:15000}).catch(async e=>{throw Error((await aux.locator('#notice').innerText())+' '+e.message)});
  const docs=await get(lead,'/api/documents');
  assert.equal(docs.length,2);
  const list=await get(lead,'/api/checklist?period='+period);
  for(const d of docs){
    assert.equal(d.status,'待确认');assert.equal(d.hints.length,1);
    const unit=d.hints[0],item=list.find(x=>x.unit===unit&&x.label===(unit==='a'?'采购合同':'服务合同'));
    await api(lead,'/api/confirm',{id:d.id,unit,period,item:item.id});
    const raw=await lead.request.get(origin+'/api/documents/'+d.id+'/original');
    assert.deepEqual(await raw.body(),await fs.readFile(require('node:path').join(__dirname,'samples',d.name)));
  }
  pass('本轮两份新 PDF 从隔离选件进入待确认，按不同单位归档，可下载一致原件。');
  for(const [p,sample] of [[aux,'YF-QA-DRAFT.pdf'],[lead,'YF-QA-SIGNED.pdf']])assert.equal((await p.request.get(origin+'/api/sample/'+sample)).status(),200);
  const active=(await get(aux,'/api/fee-ledger')).contracts.find(x=>x.code==='QA-C1');
  await api(aux,'/api/fee-draft',{contract:active.id,period,due:prev,activity:'有经营业务',proof:'历史付款约定的隔离日期情景'});
  const overdue=(await get(aux,'/api/fee-ledger')).contracts.find(x=>x.id===active.id).bills[0];
  await api(lead,'/api/fee-review',{bill:overdue.id,decision:'批准',proof:'已核对模拟账单'});
  await go(aux,'flows');await aux.getByRole('button',{name:'登记四流与暂估'}).click();
  const fields={unit:'a',period,title:'QA-DEC-采购及对账',contract:'QA-采购合同',fund:'QA-付款流水',payer:'第三方付款',expected:'10000',received:'8000',due:prev,difference:'120',wages:'10',insured:'8',basis:'十二月虚构账务核对表'};
  await fill(aux,fields);
  const total=aux.locator('[data-cost-total]');
  assert.equal(await total.textContent(),'待补录');
  await fill(aux,{costInvoice:'0',payrollCost:'0'});
  assert.equal(await total.textContent(),'¥0.00');
  await fill(aux,{costInvoice:'0.1',payrollCost:'0.2'});
  assert.equal(await total.textContent(),'¥0.30');
  await aux.getByRole('button',{name:'按已到票金额带入'}).click();
  assert.equal(await aux.locator('[name=costInvoice]').inputValue(),'8000');
  await fill(aux,{costInvoiceProof:'QA-购入成本票清单',payrollCost:'3000',payrollProof:'QA-本笔工资分摊表'});
  assert.equal(await total.textContent(),'¥11,000.00');
  await save(aux);
  const costRow=aux.locator('#serviceBody tr').filter({hasText:fields.title});
  await costRow.getByText('¥11,000.00',{exact:true}).waitFor();
  await costRow.getByText('¥2,000.00',{exact:true}).waitFor();
  await aux.locator('#serviceBody .sheet-scroll').screenshot({path:require('node:path').join(evidence,'flow-costs.png')});
  await go(lead,'risks');const board=await get(gm,'/api/control-board');assert.equal(new Set(board.risks.map(r=>r.kind)).size,5);
  const risk=board.risks.find(r=>r.kind==='暂估发票');assert.match(risk.reason,/2000.00/);
  async function riskAction(p,action,proof){
    await go(p,'risks');await p.locator('[data-risk="'+risk.id+'"]').click();await fill(p,{action,proof});await save(p);
  }
  await riskAction(aux,'提交独立复核','比对合同、到票与暂估余额');
  await api(aux,'/api/control-review',{id:risk.id,version:2,action:'出具风险报告',proof:'模拟本人再审'},400);
  await riskAction(lead,'出具风险报告','已复核差额，建议客户补充两千元票据。');
  await lead.locator('[data-risk="'+risk.id+'"]').click();
  const [download]=await Promise.all([lead.waitForEvent('download'),lead.locator('#riskExport').click()]);
  await download.saveAs(require('node:path').join(evidence,'风险报告样例.txt'));await lead.locator('#close').click();
  await riskAction(aux,'登记已发送','模拟在测试群向虚构联系人发送');await riskAction(aux,'登记客户确认','模拟客户回复确认');
  await go(aux,'flows');await aux.getByRole('button',{name:'更新依据'}).click();
  await fill(aux,{received:'10000',invoice:'QA-全额票据',basis:'虚构全额到票凭据',costInvoice:'9800.25',costInvoiceProof:'QA-归属于本笔的成本分配表'});
  assert.equal(await total.textContent(),'¥12,800.25');await save(aux);
  const after=await get(gm,'/api/control-board');assert.equal(after.risks.find(r=>r.id===risk.id).status,'已解除');
  assert.equal(after.entries[0].history.length,2);
  const row=after.entries[0];
  assert.deepEqual(row.history.map(v=>v.data.costInvoice),[980025,800000]);
  await go(gm,'flows');await gm.getByRole('button',{name:'历史版本'}).click();
  await gm.getByText('两项成本合计 ¥12,800.25',{exact:true}).waitFor();
  await gm.getByText('两项成本合计 ¥11,000.00',{exact:true}).waitFor();
  await gm.locator('#close').click();
  const legacyEdit={...fields,id:row.id,version:row.version,received:'10000',invoice:'QA-全额票据',basis:'虚构旧表单修改核对依据'};
  await api(aux,'/api/control-entry',{...legacyEdit,payrollCost:'-1'},400);
  await api(aux,'/api/control-entry',{...legacyEdit,payrollProof:' '},400);
  await api(aux,'/api/control-entry',{...legacyEdit,costInvoice:'2.001'},400);
  await api(aux,'/api/control-entry',legacyEdit);
  await api(aux,'/api/control-entry',legacyEdit,400);
  const kept=(await get(gm,'/api/control-board')).entries.find(e=>e.id===row.id);
  assert.equal(kept.data.payrollCost,300000);assert.equal(kept.data.costInvoice,980025);
  assert.equal(kept.data.payrollProof,'QA-本笔工资分摊表');assert.equal(kept.history.length,3);
  assert.equal(after.risks.find(r=>r.kind==='涉税交易').status,'待人工核对');
  pass('共享账单和四流证据触发五类风险，部分到票、报告独立复核、签收、补齐撤警及版本留痕均通过。');
  pass('成本票和本笔工资分别留据，合计与待补票独立计算；主管可回查两次归集金额，旧表单修订保留成本数据。');
  await go(aux,'policy');await aux.getByRole('button',{name:'登记政策及适用单位'}).click();
  await fill(aux,{unit:'a',name:'虚构政策适用演练（无效）',number:'QA-DEC-V1',source:'https://example.gov.cn/qa-only',effective:today,scope:'隔离商贸单位',owner:'lin',proof:'虚构政策，仅验证适用判断'});await save(aux);
  const policy=(await get(lead,'/api/policy'))[0];await api(aux,'/api/policy-step',{id:policy.id,version:1,action:'核准适用',proof:'本人自审'},400);
  for(const [p,action] of [[lead,'核准适用'],[aux,'登记落实结果']]){
    await go(p,'policy');await p.locator('[data-policy="'+policy.id+'"]').click();await fill(p,{action,proof:'虚构演练记录'});await save(p);
  }
  assert.equal((await get(gm,'/api/policy'))[0].history.length,3);
  pass('政策原文登记、主管适用复核、按单位落实和结果留痕通过。');
  const details={
    intake:{mode:'承接原有账套',cutoff:today,lastPeriod:prev.slice(0,7),inventory:'虚构交接清册',balances:'虚构余额核对表',issues:'无'},
    payroll:{payrollMode:'有工资明细',roster:'虚构入职一人',source:'虚构工资表',payroll:'QA01|演练甲|5000|300|150|25|0'},
    income:{profit:'80000',increases:'100',decreases:'25',adjustment:'虚构调整清单',liability:'300',prepaid:'200'},
    annual:{registration:'虚构登记核对',equity:'虚构出资核对',financial:'虚构财务附表',disclosure:'虚构企业确认范围'}
  };
  for(const [kind,data] of Object.entries(details)){
    const board=await get(lead,'/api/special-jobs');const t=board.types[kind],p=t.period==='month'?period:'2025';
    await go(lead,'invoices');await lead.locator('[data-special="'+kind+'"]').click();
    const create={unit:'a',contract:String(contract.id),owner:'lin',reviewer:'zhou',period:p,due:today,scopeDecision:kind==='payroll'?'另行书面委托':'合同已包含',proof:'虚构专项条款或补充委托 QA-'+kind};
    await api(lead,'/api/special-job',{...create,kind,scopeDecision:'待补委托'},400);
    await fill(lead,create);assert.match(await lead.locator('#specialScope').innerText(),/专项服务/);await save(lead);
    await api(lead,'/api/special-job',{...create,kind},400);
    const job=(await get(lead,'/api/special-jobs')).jobs.find(j=>j.kind===kind);
    const actions=[t.prep,'独立复核','登记客户确认办理稿',...t.steps.map(s=>s[1]),'登记企微交付','登记客户签收'];
    for(const [i,action] of actions.entries()){
      const who=i===1?lead:aux;
      await go(who,'invoices');await who.locator('[data-open="'+job.id+'"]').click();
      await fill(who,{...(i===0?data:{}),proof:'虚构 '+action+' 凭据'});await save(who);
    }
    const ended=(await get(gm,'/api/special-jobs')).jobs.find(j=>j.id===job.id);assert.equal(ended.next,'已签收');assert.equal(ended.history.length,actions.length+1);
    if(kind==='payroll')assert.match(ended.data.summary,/4525.00/);
    if(kind==='income')assert.match(ended.data.summary,/100.00/);
    pass(t.name+'通过独立登录、底稿、复核、外部办理结果、交付至客户签收。');
  }
  for(const j of (await get(aux,'/api/field-jobs')).jobs.filter(x=>['工商变更','工商注销'].includes(x.kind))){
    const steps=['确认需求','核验材料','登记提交','登记受理','登记领证或结果','登记成果交付','登记客户签收','归档全套资料'];
    for(const action of steps){
      await go(aux,'invoices');await aux.locator('[data-field="'+j.id+'"]').click();
      await fill(aux,{proof:'虚构'+j.kind+' '+action+' 凭据'});await save(aux);
    }
    const end=(await get(gm,'/api/field-jobs')).jobs.find(x=>x.id===j.id);
    assert.equal(end.next,'已归档');assert.equal(end.events.length,9);
  }
  pass('工商变更和注销分别办理完八个节点，归档和经办记录均可回看。');
  await go(gm,'logs');await gm.locator('#nextAudit').click();await gm.locator('#serviceBody').getByText('第 2 页',{exact:false}).first().waitFor();
  const ledger=await get(gm,'/api/history?unit=a');assert.ok(ledger.rows.length);assert.ok(ledger.rows.every(r=>r.unit==='a'&&r.name&&r.at&&r.action));
  await api(gm,'/api/history?unit=unlisted',undefined,400);
  await gm.locator('#prevAudit').click();await gm.locator('#prevAudit:disabled').waitFor();
  await gm.screenshot({path:require('node:path').join(evidence,'history.png')});
  pass('共享办理记录由经办台账实时汇总，分页、单位筛选及越权范围校验通过。');
  await go(lead,'invoices');await lead.locator('#specialList tr').nth(1).waitFor();await lead.locator('#specialList').screenshot({path:require('node:path').join(evidence,'special.png')});
};
