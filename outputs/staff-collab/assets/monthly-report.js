'use strict';

const reportAmounts={revenue:'营业收入',cost:'营业成本',expenses:'期间费用',profit:'净利润',tax:'本期申报应纳税额',paid:'已确认缴纳税额'};
function reportButton(unit){
  const r=unit.plan.reports[0],state=r?.state;
  let action='查看财务成果月报';
  if(ctx.role==='主办会计')action=r?'办理财务成果月报':'编制财务成果月报';
  if(ctx.canSupervise&&state==='待审核')action='审核财务成果月报';
  if(unit.plan.owner===ctx.employee&&state==='已通过')action='登记月报发送';
  return '<button data-report-unit="'+safe(unit.id)+'">'+action+'</button>'+(r?'<small> V'+r.edition+' · '+safe(state)+'</small>':'');
}
function reportDocs(r){
  const base='/api/monthly-reports/'+r.id+'/';
  const links=[];
  if(['已通过','已发送'].includes(r.state)){
    links.push('<a href="'+base+'pdf" download>下载客户版 PDF</a>');
    if(r.attachments.length)links.push('<a href="'+base+'bundle" download>下载 PDF 和已核准附件</a>');
  }
  if(ctx.canSupervise||ctx.role==='主办会计')links.push('<a href="'+base+'word" download>下载内部工作稿（Word）</a>');
  return links.join(' · ');
}
function firstReviewHistory(v){
  const rows=v.body?.riskChecks;
  if(!rows?.length)return '';
  return '<details><summary>查看主办初核记录（'+rows.length+' 项）</summary>'+rows.map(c=>
    '<p><strong>'+safe(c.kind+' · '+c.decision)+'</strong><br>'+safe(c.basis)+
    (c.note?'<br>'+safe('内部说明 · '+c.note):'')+(c.checkedAt?'<br>'+safe(v.makerName+' · '+stamp(c.checkedAt)):'')+'</p>').join('')+'</details>';
}
function reportPanel(u,period){
  const plan=u.plan,r=plan.reports[0];
  const base={unit:u.id,period,id:r?.id??null,revision:r?.revision||0};
  const save=(action,p)=>post('/api/monthly-reports',{...p,...base,action});
  let header='<p>'+safe(u.name+' · '+period)+' · '+safe(plan.filing?'实际申报 '+plan.filing.filed.slice(0,10)+' / 应于 '+plan.filing.follow_due+' 前交付':'尚待登记申报回执')+'</p>';
  for(const v of plan.reports){
    const shipment=plan.deliveries.find(s=>s.id===v.shipment);
    header+='<details class="change-log" '+(v===r?'open':'')+'><summary>'+safe('V'+v.edition+' · '+v.state+' · 编制 '+v.makerName)+'</summary>'+
      (v.reviewName?'<p>'+safe('审核 '+v.reviewName+(v.reviewed?' · '+stamp(v.reviewed):'')+(v.note?' · '+v.note:''))+'</p>':'')+
      (shipment?'<p>'+safe('实际发送 '+shipment.sent+' · 经办 '+shipment.actorName+' · '+shipment.recipient+' · '+shipment.evidence)+'</p>':'')+
      (v.attachments.length?'<p>'+safe('随附资料 · '+v.attachments.join('、'))+'</p>':'')+reportDocs(v)+firstReviewHistory(v)+'</details>';
  }
  const missing=u.items.filter(x=>!x.files.length).map(x=>x.label);
  header+='<p class="muted">'+safe('应交清单 · '+(missing.join('、')||(u.items.length?'已收齐':'尚未设置')))+'</p>';
  const maker=ctx.role==='主办会计',canEdit=maker&&(!r||r.state!=='待审核')&&(!r||r.state!=='草稿'||r.maker===ctx.employee);
  const maySend=plan.owner===ctx.employee&&r?.state==='已通过';
  const review=ctx.canSupervise&&r?.state==='待审核'&&r.maker!==ctx.employee;
  if(review){reviewReport(u,r,header,base,save);return}
  const actions=(canEdit?'<button id="writeReport">'+(r&&['已发送','已通过','已退回'].includes(r.state)?'编制修订版':'填写月报')+'</button> ':'')+(maySend?'<button class="primary" id="sendReport">登记企微发送</button>':'');
  serviceDialog('财务成果月报',header,actions||(!r?'<p>等待主办会计编制本月报告。</p>':''),'');
  if(canEdit)$('writeReport').onclick=()=>writeReport(u,r,period,save);
  if(maySend)$('sendReport').onclick=()=>serviceDialog('登记企微发送',header,
    serviceField('recipient','实际收件人或企微群')+serviceField('sent','实际发送时间（北京时间）','datetime-local')+
    serviceField('evidence','企微发送凭据或消息位置'),'保存实际发送记录',p=>save('登记企微发送',p));
}
function makerRiskCard(signal,old){
  const previous=old?.version===signal.version?old:{};
  const choice=previous.decision||'待核对';
  const labels=['提请复审','仅内部留痕','本期不适用'];
  const controls=labels.map(label=>'<label class="report-choice"><input type="radio" name="issue-'+signal.id+'" value="'+label+'" '+(choice===label?'checked':'')+'> '+label+'</label>').join('');
  return '<fieldset data-risk-check="'+signal.id+'" data-version="'+signal.version+'"><legend>'+safe(signal.kind)+'</legend>'+
    '<p>'+safe(signal.risk)+'</p><small>'+safe('识别依据 · '+signal.basis)+'</small>'+
    '<div class="risk-decisions">'+controls+'</div>'+
    '<div data-public-fields '+(choice==='提请复审'?'':'hidden')+'>'+
    '<label>拟提交的风险描述<textarea data-risk-text maxlength="600" rows="2">'+safe(previous.risk??signal.risk)+'</textarea></label>'+
    '<label>拟提交的建议（选填）<textarea data-advice-text maxlength="600" rows="2">'+safe(previous.advice??signal.advice)+'</textarea></label></div>'+
    '<details '+(previous.note?'open':'')+'><summary>内部核对说明（选填）</summary><label>核对说明<input data-note maxlength="500" value="'+safe(previous.note||'')+'"></label></details></fieldset>';
}
function makerRiskValues(container){
  return Array.from(container.querySelectorAll('[data-risk-check]'),card=>({
    id:Number(card.dataset.riskCheck),version:Number(card.dataset.version),
    decision:card.querySelector('input[type=radio]:checked')?.value||'待核对',
    risk:card.querySelector('[data-risk-text]').value,advice:card.querySelector('[data-advice-text]').value,note:card.querySelector('[data-note]').value
  }));
}
function writeReport(u,r,period,save){
  const body=r?.body||{},filing=u.plan.filing;
  const text=(key,label,value='')=>'<label>'+label+'<textarea name="'+key+'" maxlength="1600" rows="2">'+safe(body[key]??value)+'</textarea></label>';
  const nums=Object.entries(reportAmounts).map(([key,label])=>'<label>'+label+(key==='paid'?'（可留空，显示待核实）':'（元）')+
    '<input type="number" step=".01" name="'+key+'" value="'+safe(body[key]??'')+'"></label>').join('');
  const header='<p>'+safe(u.name+' · '+period)+'</p>'+(r?.state==='已退回'?'<p>'+safe('退回原因 · '+r.note)+'</p>':'');
  const form=serviceDialog('编制财务成果月报',header,
    '<section class="maker-risk-review"><h3>系统识别风险 · 主办初核</h3>'+
    '<p>逐项核对本单位本月的识别依据。选择「提请复审」后，可修改风险描述和给客户的建议。</p>'+
    '<div data-risk-list></div><p data-risk-status role="status"></p><button type="button" data-refresh-risks>刷新识别结果</button></section>'+
    text('services','本月已完成的服务',filing?'已完成本期账务复核及纳税申报。':'')+'<div class="report-figures">'+nums+'</div>'+
    text('source','核对过的账务报表、申报回执等来源（内部）')+
    text('followup','需要客户配合的事项（选填）')+
    text('risk','人工补充的其他风险（选填，每行一项）')+
    text('advice','人工补充的其他建议（选填，每行一项）')+
    '<label class="report-choice"><input type="checkbox" name="confirmed"> 已核对核心数据，尚缺资料不影响列示的数字</label>'+
    serviceSelect('action','本次操作',selectOptions(['提交审核','保存草稿'])),'保存月报',p=>{
      if(!loaded)throw Error('请先刷新系统识别结果');
      const riskChecks=makerRiskValues(list);
      for(const c of riskChecks)delete p['issue-'+c.id];
      return save(p.action,{...p,riskChecks,confirmed:p.confirmed==='on'});
    });
  const list=form.querySelector('[data-risk-list]'),status=form.querySelector('[data-risk-status]'),refresh=form.querySelector('[data-refresh-risks]');
  let loaded=false;
  list.onchange=e=>{
    if(e.target.type==='radio')e.target.closest('fieldset').querySelector('[data-public-fields]').hidden=e.target.value!=='提请复审';
  };
  async function loadRisks(){
    const prior=new Map([...(body.riskChecks||[]),...makerRiskValues(list)].map(c=>[c.id,c]));
    const submit=form.querySelector('[type=submit]');
    loaded=false;submit.disabled=true;refresh.disabled=true;status.textContent='正在核对本月风控台账…';
    try{
      const signals=await api('/api/report-risk-options?'+new URLSearchParams({unit:u.id,period}));
      if(!form.isConnected)return;
      list.innerHTML=signals.map(s=>makerRiskCard(s,prior.get(s.id))).join('');
      status.textContent=signals.length?'本月共识别 '+signals.length+' 项。':'本单位本月已登记的数据暂未触发风险提示。如有其他发现，可在下方补充。';
      loaded=true;
    }catch(error){status.textContent='读取失败，请刷新识别结果。'+why(error)}
    finally{submit.disabled=!loaded;refresh.disabled=false}
  }
  refresh.onclick=loadRisks;
  loadRisks();
}
function reviewReport(u,r,header,base,save){
  const d=r.body;
  header+=serviceTable(['核心指标','金额（元）'],Object.entries(reportAmounts).map(([k,l])=>[safe(l),safe(d[k]||'待核实')]))+
    '<p>'+safe('服务事项 · '+d.services)+'</p><p>'+safe('取数依据（内部） · '+d.source)+'</p><p>'+safe('客户需配合 · '+(d.followup||'本期无需补充资料。'))+'</p>';
  const candidates=(label,kind,items)=>items.some(x=>x[1])?'<fieldset><legend>'+label+'</legend>'+items.filter(x=>x[1]).map(([v,s])=>
    '<label class="report-choice"><input type="checkbox" data-include="'+kind+'" value="'+safe(v)+'"> '+safe(s)+'</label>').join('')+'</fieldset>':'';
  const lines=key=>(d[key+'Options']??d[key].split('\n')).map((x,i)=>[i,x.trim()]);
  const picks=()=>Object.fromEntries(['risk','advice','files'].map(key=>[key,[...form.querySelectorAll('[data-include="'+key+'"]:checked')].map(n=>key==='files'?n.value:Number(n.value))]));
  const form=serviceDialog('审核财务成果月报',header,
    '<p>勾选客户应看到的内容和随附原件，未勾选项留在内部。</p>'+
    candidates('风险描述','risk',lines('risk'))+candidates('办理建议','advice',lines('advice'))+
    candidates('随附的当月已归档原件','files',u.files.map(f=>[f.id,f.name]))+
    '<button type="button" id="previewReport">预览所选内容（内部 PDF）</button>'+
    serviceSelect('decision','审核决定',selectOptions(['审核通过','退回补齐']))+
    '<label id="reportReturn" hidden>退回原因<textarea name="note" maxlength="500"></textarea></label>',
    '确认审核决定',p=>save(p.decision,{...p,...picks()}));
  form.elements.decision.onchange=()=>{
    const back=form.elements.decision.value==='退回补齐';$('reportReturn').hidden=!back;form.elements.note.required=back;
  };
  $('previewReport').onclick=async e=>{
    const button=e.currentTarget;button.disabled=true;
    try{
      const res=await fetch('/api/report-preview',{method:'POST',headers:{'X-Intake':'1','Content-Type':'application/json'},body:JSON.stringify({...base,...picks(),action:'预览'})});
      if(!res.ok)throw Error((await res.json()).error);
      const url=URL.createObjectURL(await res.blob()),link=document.createElement('a');
      link.href=url;link.download=u.name+'_'+base.period+'_内部审核预览.pdf';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(err){form.querySelector('[role=alert]').textContent=why(err)}finally{button.disabled=false}
  };
}
