'use strict';

function correctionSummary(r){
  const d=r.details;
  const from=ctx.units[r.source_unit]+(d.sourceCode?' / '+d.sourceCode:'');
  const to=ctx.units[r.target_unit]+(d.targetCode?' / '+d.targetCode:'');
  const reversed=JSON.parse(r.reversal||'[]').map(a=>a.period+' '+yuan(a.amount)).join('、');
  return '<article class="change-log"><strong>'+safe(d.name+' · '+r.status)+'</strong><p>'+safe(from+' → '+to)+'</p>'+
    (d.amount!=null?'<p>'+safe(yuan(d.amount)+' · '+d.start+' 至 '+d.end)+'</p>':'<p>'+safe(d.period+' · '+d.itemLabel)+'</p>')+
    '<p>'+safe(r.makerName+' 申请 · '+stamp(r.created)+' · '+r.reason)+'</p>'+
    (r.decided?'<p>'+safe(r.reviewName+' 复核 · '+stamp(r.decided)+' · '+r.decision_note)+'</p>':'')+
    (reversed?'<p>'+safe('原核销已冲回 · '+reversed)+'</p>':'')+
    (d.newAllocations?'<p>'+safe('更正时新合同核销 · '+(d.newAllocations.map(a=>a.period+' '+yuan(a.amount)).join('、')||'暂未抵扣'))+'</p>':'')+'</article>';
}
function decideChange(r){
  const can=r.status==='待复核'&&r.maker!==ctx.employee&&ctx.canSupervise;
  serviceDialog('归属更正复核',correctionSummary(r),can?serviceSelect('decision','复核决定',selectOptions(['批准','退回']))+
    serviceField('note','复核意见'):'',can?'保存复核决定':'',p=>post('/api/change-review',{...p,id:r.id}));
}
async function changeForm(kind,record,source){
  const doc=kind==='资料', key=String(record.id);
  const history=(await api('/api/changes')).filter(x=>x.kind===kind&&x.record===key);
  const header='<p>'+safe(doc?record.name+' · '+record.company:record.ref+' · '+yuan(record.amount)+' · '+ctx.units[source.unit]+' / '+source.code)+'</p>'+
    history.map(correctionSummary).join('');
  const pending=history.find(r=>r.status==='待复核');
  if(pending){decideChange(pending);return}
  const targets=doc?ctx.groups[record.room].units.filter(k=>k!==record.unit).map(k=>[k,ctx.units[k]]):
    feeData.contracts.filter(c=>c.id!==source.id).map(c=>[String(c.id),ctx.units[c.unit]+' / '+c.code]);
  if(doc)await loadChecklist(record.period);
  const form=serviceDialog('申请'+kind+'归属更正',header,targets.length?
    serviceSelect('target',doc?'更正到单位':'更正到单位和合同',[['','请选择'],...targets])+
    (doc?'<div id="changeItem"></div>':'')+serviceField('reason','更正原因与核对依据'):'<p>没有其他授权归属可选。</p>',
    targets.length?'提交给另一人复核':'',p=>post('/api/changes',{...p,kind,record:key,item:p.item?Number(p.item):null}));
  if(doc&&form){
    const refresh=()=>{
      const items=(checklistByMonth.get(record.period)||[]).filter(x=>x.unit===form.elements.target.value);
      $('changeItem').innerHTML='<label>目标应交项目<select name="item">'+choices([['','补充资料（不抵扣缺件）'],...items.map(x=>[x.id,x.label])])+'</select></label>';
    };
    form.elements.target.onchange=refresh;refresh();
  }
}

let taskSignature='', personalTasks=[], focusDocument='';
function renderTasks(tasks,unit){
  const relevant=tasks.filter(t=>!unit||t.unit===unit||t.target===unit||(!t.unit&&ctx.groups[t.room]?.units.includes(unit)));
  const signature=JSON.stringify(relevant);
  if(signature===taskSignature)return;
  taskSignature=signature;personalTasks=relevant;
  $('taskBox').innerHTML='<h2>待我办理 · '+relevant.length+'</h2>'+(relevant.length?'<p class="muted">包含各月份尚待你处理的事项。</p>'+
    relevant.map((t,i)=>'<div class="todo-row"><div><strong>'+safe(t.label)+'</strong><small>'+safe([ctx.units[t.unit]||ctx.groups[t.room]?.name,t.period,t.due?'截止 '+t.due:''].filter(Boolean).join(' · '))+'</small></div><button data-task="'+i+'">办理</button></div>').join(''):'<p>当前范围没有轮到你办理的事项。</p>');
}
$('taskBox').onclick=async e=>{
  const b=e.target.closest('[data-task]');if(!b)return;
  const t=personalTasks[Number(b.dataset.task)];b.disabled=true;
  try{
    if(await operationTask(t))return;
    if(t.kind==='manual'){
      $('month').value=t.period;$('room').value=t.room;buttons();tab='全部';focusManual=t.key;
      location.hash='docs';return;
    }
    if(t.kind==='doc'){
      $('month').value=t.period;$('room').value=t.room;buttons();tab='待确认';focusDocument=t.key;
      location.hash='docs';return;
    }
    if(t.kind==='month'||t.kind==='report'){
      const board=await api('/api/month-service?period='+encodeURIComponent(t.period));
      const unit=board.units.find(u=>u.id===t.unit);
      if(unit){if(t.kind==='report')reportPanel(unit,t.period);else monthlyActions(unit,t.period);return}
    }
    if(t.kind==='bill'){
      const data=await api('/api/fee-ledger');
      for(const c of data.contracts){const bill=c.bills.find(x=>x.id===t.key);if(bill){billDetail(c,bill);return}}
    }
    if(t.kind==='invoice'){invoiceRows=await api('/api/invoices');if(invoiceRows.some(r=>r.id===t.key)){viewInvoice(t.key);return}}
    if(t.kind==='change'){
      const item=(await api('/api/changes')).find(r=>r.id===t.key);
      if(item){decideChange(item);return}
    }
    await home();$('homeNotice').textContent='事项已变更，请查看更新后的待办。';
  }catch(error){reportError(error)}finally{b.disabled=false}
};
function focusPendingDocument(){
  if(!focusDocument)return;
  const card=Array.from($('records').children).find(n=>n.dataset.id===focusDocument);focusDocument='';
  if(card){card.scrollIntoView({block:'center'});card.querySelector('[data-unit]')?.focus({preventScroll:true})}
  else status('这份资料的办理状态已变化，请刷新台账。');
}
function mismatch(row,unit){return unit&&row.hints.length&&!row.hints.includes(unit)}
function disagreement(row,draft){
  return '<label class="ownership-warning" '+(mismatch(row,draft.unit)?'':'hidden')+'>所选单位与识别建议不同，请填写核对依据<input data-override maxlength="500" value="'+safe(draft.overrideReason)+'"></label>';
}
function deliveryHistory(plan){
  return (plan?.deliveries||[]).map(d=>{
    const links=[[d.report_doc,'交付物原件'],[d.proof_doc,'发送凭据原件']].filter(([id])=>id).map(([id,label])=>'<a href="/api/documents/'+encodeURIComponent(id)+'/original" download>'+label+'</a>').join(' · ');
    const missing=JSON.parse(d.missing);
    return '<article class="change-log"><strong>'+safe(d.kind+' · '+d.report)+'</strong><p>'+safe('发送给 '+d.recipient+' · '+d.sent+' · '+d.evidence)+'</p>'+
      (d.explanation?'<p>'+safe('当时缺件 '+(missing.join('、')||'无')+' · '+d.explanation)+'</p>':'')+
      links+'</article>';
  }).join('');
}
function monthlyActions(unit,period){
  const plan=unit.plan,stage=plan?.stage,actions=[];
  const missing=unit.items.filter(i=>!i.files.length).map(i=>i.label);
  if(plan?.owner===ctx.employee&&stage==='待办理')actions.push('提交复核');
  if(plan?.owner===ctx.employee&&stage==='待交付'&&(unit.files.length||ctx.manualEnabled))actions.push('阶段性资料交接');
  if(plan?.owner===ctx.employee&&stage==='待申报')actions.push('登记申报回执');
  if(ctx.canSupervise&&plan?.reviewer===ctx.employee&&stage==='待复核')actions.push('通过复核','退回');
  if(ctx.canSupervise&&(!plan||stage==='待办理'))actions.push('安排');
  if(ctx.canSupervise&&plan&&stage!=='已签收')actions.push('改派');
  if(plan&&[plan.owner,plan.reviewer].includes(ctx.employee)&&['已交付','已签收'].includes(stage))actions.push('登记回访反馈');
  const header='<p>'+safe(unit.name+' · '+period+' · '+(stage||'待安排'))+'</p><p>'+safe('尚缺资料 · '+(unit.items.length?(missing.join('、')||'已收齐'):'未设清单'))+'</p>'+
    (plan?'<p>'+safe('经办 '+plan.ownerName+' · 复核 '+plan.reviewName+' · 截止 '+plan.due)+'</p>':'')+(plan?.filing?'<p>'+safe('申报回执 '+plan.filing.receipt+' · 财税说明应于 '+plan.filing.follow_due+' 前发送'+(plan.filing.calendar_exact?'':'（请核对该年度调休）'))+'</p>':'')+deliveryHistory(plan)+(plan?.feedback||[]).map(f=>'<p>'+safe('客户反馈 · '+f.contact+' · '+f.proof+' · 经办 '+f.name)+'</p>').join('')+
    (plan?.events?.length?'<details><summary>办理记录 · '+plan.events.length+'</summary>'+plan.events.map(e=>'<p>'+safe(stamp(e.at)+' · '+e.name+' · '+e.action+' · '+e.proof)+'</p>').join('')+'</details>':'');
  const form=serviceDialog('月度办理记录',header,actions.length?serviceSelect('action','办理动作',selectOptions(actions))+'<div id="phaseFields"></div>':'',
    actions.length?'保存办理记录':'',p=>post('/api/month-service',{...p,unit:unit.id,period,version:plan?.version||0}));
  if(!form)return;
  function update(){
    const a=form.elements.action.value;
    let body='';
    if(a==='安排'||a==='改派')body=serviceSelect('owner','经办人',[['','请选择'],...Object.entries(unit.assignees)],plan?.owner)+
      serviceSelect('reviewer','复核人',[['','请选择'],...Object.entries(unit.reviewers)],plan?.reviewer)+serviceField('due','约定交付截止日','date',plan?.due);
    if(a==='阶段性资料交接'){
      body=serviceSelect('reportDoc','本次交接资料',[...unit.files.map(d=>[d.id,d.name]),...(ctx.manualEnabled?[['manual','手动录入（纸质或未上传）']]:[])])+'<div id="deliverySource"></div>'+
        serviceField('recipient','实际接收人')+serviceField('sent','实际发送时间（北京时间）','datetime-local')+
        serviceField('evidence','发送凭据或消息位置')+serviceField('explanation','本次资料交接范围');
    }else if(a==='登记回访反馈'){
      body=serviceField('contact','客户实际反馈人')+serviceField('proof','客户需求、意见及企微沟通凭据');
    }else if(a==='登记申报回执'){
      body=serviceField('filed','实际申报时间（北京时间）','datetime-local')+serviceField('receipt','税务系统回执编号或截图归档位置')+serviceField('proof','实际企微告知记录或截图发送凭据');
    }else{
      body+=serviceField('proof',({'安排':'安排依据','改派':'改派原因','提交复核':'本月完成事项及待说明资料','通过复核':'复核结论','退回':'退回原因'})[a]);
    }
    $('phaseFields').innerHTML=body;
    if(a==='阶段性资料交接'){
      const field=form.elements.reportDoc;
      const sync=()=>{$('deliverySource').innerHTML=field.value==='manual'?
        '<p class="manual-tip">只登记阶段性交接，不冲减缺件，不替代月报审核和交付。</p>'+
        serviceField('materialName','资料名称')+serviceField('materialPlace','原件位置或交接单编号'):''};
      field.onchange=sync;sync();
    }
  }
  form.elements.action.onchange=update;update();
}
async function historyList(kind,contract){
  const entries=(await api('/api/changes')).filter(r=>{
    if(r.kind!==kind)return false;
    if(contract)return [r.details.sourceContract,r.details.targetContract].includes(contract);
    const unit=selectedUnit(),room=$('room').value;
    return (!unit||[r.source_unit,r.target_unit].includes(unit))&&(!room||r.details.room===room)&&r.details.period===$('month').value;
  });
  serviceDialog(kind+'归属更正记录','',entries.map(r=>correctionSummary(r)+(r.status==='待复核'&&r.maker!==ctx.employee&&ctx.canSupervise?'<button data-decide="'+r.id+'">复核申请</button>':'')).join('')||'<p>当前范围暂无更正记录。</p>','');
  for(const b of $('details').querySelectorAll('[data-decide]'))b.onclick=()=>decideChange(entries.find(r=>r.id===Number(b.dataset.decide)));
}
$('docChanges').onclick=()=>historyList('资料').catch(reportError);
