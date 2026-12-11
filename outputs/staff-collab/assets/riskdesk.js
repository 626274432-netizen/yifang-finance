'use strict';
const controlPages={'#risks':'风险复核','#flows':'四流与暂估','#policy':'财税政策','#seals':'印鉴移交与使用','#logs':'办理记录'};
function costSubtotal(invoice,payroll){
  return invoice==null||payroll==null?'待补录':yuan(invoice+payroll);
}
function costAmount(value){
  return value==null?'未登记':yuan(value);
}
function costSection(d){
  const money=(name,label)=>'<label>'+label+'（元）<input name="'+name+'" type="number" min="0" max="999999999999.99" step="0.01" value="'+(d[name]==null?'':d[name]/100)+'"></label>';
  const proof=(name,label)=>'<label>'+label+'<input name="'+name+'" maxlength="500" value="'+safe(d[name]||'')+'"></label>';
  return '<fieldset class="flow-costs"><legend>本笔成本归集</legend>'+
    '<small>按本笔业务应承担的金额填写。尚未核定可留空，已核定为零填 0。</small>'+
    money('costInvoice','企业取得的成本发票归集金额')+
    '<button type="button" data-copy-received>按已到票金额带入</button>'+
    proof('costInvoiceProof','成本发票依据（票号、清单或归档位置）')+
    money('payrollCost','分摊到本笔业务的工资费用')+
    proof('payrollProof','工资费用依据（工资表、分摊表或归档位置）')+
    '<p><strong>两项成本合计</strong>　<output data-cost-total></output></p></fieldset>';
}
function evidenceForm(entry){
  const d=entry?.data||{}, unit=entry?.unit||selectedUnit();
  const frm=serviceDialog(entry?'更新业务依据':'登记四流与暂估','',serviceSelect('unit','服务单位',[['','请选择'],...Object.entries(ctx.units)],unit)+
    serviceField('period','业务所属月','month',entry?.period||$('month').value)+serviceField('title','业务事项或编号','text',entry?.title)+
    [['contract','交易合同'],['invoice','发票'],['fund','收付款流水'],['delivery','货运、出入库或服务验收']].map(([k,label])=>
      '<label>'+label+'依据（可留空）<input name="'+k+'" maxlength="500" value="'+safe(d[k]||'')+'"></label>').join('')+
    serviceSelect('payer','实际付款关系',selectOptions(['合同相对方','第三方付款','待查']),d.payer)+
    serviceField('expected','应核对票款（元）','number',(d.expected||0)/100)+serviceField('received','累计已到票（元）','number',(d.received||0)/100)+
    '<label>约定补票日（有差额时必填）<input type="date" name="due" value="'+safe(d.due||'')+'"></label>'+
    costSection(d)+
    serviceField('difference','已核对的账面差额（元）','number',(d.difference||0)/100)+
    [['wages','工资表人数'],['insured','参保记录人数']].map(([k,label])=>'<label>'+label+'（未核对可留空）<input name="'+k+'" type="number" min="0" step="1" value="'+safe(String(d[k]??''))+'"></label>').join('')+
    serviceField('basis','本次核对依据或原件归档位置'),'保存并重新检查',p=>post('/api/control-entry',{...p,unit:entry?.unit||p.unit,id:entry?.id,version:entry?.version}));
  if(entry){frm.elements.unit.disabled=true;frm.elements.period.readOnly=true;frm.elements.title.readOnly=true}
  const {costInvoice,payrollCost,costInvoiceProof,payrollProof,received}=frm.elements;
  const readCents=input=>input.value!==''&&input.validity.valid?Math.round(input.valueAsNumber*100):null;
  const updateCosts=()=>{
    frm.querySelector('[data-cost-total]').textContent=costSubtotal(readCents(costInvoice),readCents(payrollCost));
    costInvoiceProof.required=costInvoice.valueAsNumber>0;
    payrollProof.required=payrollCost.valueAsNumber>0;
  };
  frm.querySelector('[data-copy-received]').onclick=()=>{
    if(received.reportValidity()){costInvoice.value=received.value;updateCosts();costInvoiceProof.focus()}
  };
  costInvoice.oninput=payrollCost.oninput=updateCosts;
  updateCosts();
}
function controlDetail(r){
  const history='<details open><summary>核对与办理记录</summary>'+r.history.map(e=>'<p>'+safe(stamp(e.at)+' · '+e.name+' · '+e.action+' · '+e.proof)+'</p>').join('')+'</details>';
  const header='<p>'+safe(ctx.units[r.unit]+' · '+r.period+' · '+r.reason)+'</p>'+history;
  const actions=r.status==='待人工核对'?['提交独立复核']:r.status==='待独立复核'&&r.first_actor!==ctx.employee&&ctx.canSupervise?
    ['出具风险报告','判定不适用','退回补核']:r.status==='待告知客户'?['登记已发送']:r.status==='待客户确认'?['登记客户确认']:[];
  const issued=r.history.findLast(e=>e.action==='出具风险报告');
  serviceDialog(r.kind+' · '+r.status,header+(issued?'<button id="riskExport">下载已复核报告</button>':''),actions.length?
    serviceSelect('action','办理动作',selectOptions(actions))+serviceField('proof','核对依据、处理建议或实际企微沟通凭据'):'',actions.length?'保存办理结果':'',
    p=>post('/api/control-review',{...p,id:r.id,version:r.version}));
  if(issued)$('riskExport').onclick=()=>{
    const events=r.history.filter(e=>e.id<=issued.id), since=events.findLastIndex(e=>e.action==='系统初筛');
    const body=[ctx.units[r.unit]+' · '+r.kind+'风险报告','所属月份 '+r.period,...events.slice(Math.max(0,since)).map(e=>stamp(e.at)+'　'+e.name+'　'+e.action+'\n'+e.proof)].join('\n\n');
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob(['\ufeff'+body],{type:'text/plain;charset=utf-8'}));link.href=url;link.download='风险报告-'+r.id+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
  };
}
function renderControls(section,data){
  const filter=r=>!selectedUnit()||r.unit===selectedUnit(), entries=data.entries.filter(filter), risks=data.risks.filter(filter);
  const flows=section==='#flows';
  const btn=(attr,id,title)=>'<button data-'+attr+'="'+id+'">'+title+'</button>';
  const rows=flows?entries.map(r=>[safe(ctx.units[r.unit]),safe(r.period),safe(r.title),costAmount(r.data.costInvoice),costAmount(r.data.payrollCost),
    costSubtotal(r.data.costInvoice,r.data.payrollCost),yuan(r.data.expected-r.data.received),safe(r.data.due||'—'),
    btn('entry',r.id,'更新依据')+' '+btn('versions',r.id,'历史版本')]):risks.map(r=>[safe(ctx.units[r.unit]),safe(r.kind),safe(r.reason),safe(r.status),btn('risk',r.id,'核对与报告')]);
  $('serviceBody').innerHTML='<section class="ledger">'+(flows?'<div class="actions"><button class="primary" id="newControl">登记四流与暂估</button></div>':
    '<p>费用升级条件为逾期未收达到 '+yuan(data.amountLimit)+' 或逾期达到 '+data.daysLimit+' 天。待人工核对的异常由另一名主管或总经理复核。</p>')+
    (rows.length?serviceTable(flows?['单位','月份','业务事项','取得的成本发票','工资费用','两项成本合计','待补票','补票日','操作']:['单位','类别','触发依据','状态','操作'],rows):'<p class="empty">'+(flows?'当前范围还没有登记业务依据。':'当前授权范围内没有已触发的预警。')+'</p>')+'</section>';
  $('serviceBody').onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.id==='newControl')return evidenceForm();
    if(b.dataset.risk)return controlDetail(risks.find(r=>r.id===Number(b.dataset.risk)));
    const row=entries.find(r=>r.id===Number(b.dataset.entry||b.dataset.versions));
    if(b.dataset.entry)return evidenceForm(row);
    if(row)serviceDialog(row.title+' · 历史版本','',row.history.map(v=>{
      const d=v.data;
      return '<section><strong>'+safe('第 '+v.version+' 版 · '+stamp(v.at)+' · '+v.name)+'</strong><p>'+safe(d.basis)+'</p>'+
        '<p>已到票 '+yuan(d.received)+' · 待补票 '+yuan(d.expected-d.received)+'</p>'+
        '<p>成本发票 '+costAmount(d.costInvoice)+(d.costInvoiceProof?' · '+safe(d.costInvoiceProof):'')+'</p>'+
        '<p>工资费用 '+costAmount(d.payrollCost)+(d.payrollProof?' · '+safe(d.payrollProof):'')+'</p>'+
        '<p>两项成本合计 '+costSubtotal(d.costInvoice,d.payrollCost)+'</p></section>';
    }).join(''),'');
  };
}
function renderPolicy(rows){
  const filtered=rows.filter(p=>!selectedUnit()||p.unit===selectedUnit());
  $('serviceBody').innerHTML='<section class="ledger"><button id="newPolicy" class="primary">登记政策及适用单位</button>'+
    (filtered.length?serviceTable(['单位','政策文件','生效日期','责任人','状态','操作'],filtered.map(p=>[safe(ctx.units[p.unit]),safe(p.name),safe(p.effective),safe(p.ownerName),safe(p.status),'<button data-policy="'+p.id+'">查看与办理</button>'])):'<p class="empty">当前范围暂无政策适用记录。</p>')+'</section>';
  $('newPolicy').onclick=async()=>{
    try{
      const people=(await api('/api/field-jobs')).owners;
      const f=serviceDialog('登记政策及适用单位','',serviceSelect('unit','适用单位',[['','请选择'],...Object.entries(ctx.units)],selectedUnit())+
        serviceField('name','文件名称')+serviceField('number','文号及版本')+serviceField('source','官方原文网址','url')+serviceField('effective','生效日期','date')+
        serviceField('scope','适用地区、对象与本单位适用依据')+'<div id="polOwner"></div>'+serviceField('proof','影响事项、变更及拟执行措施'),'提交独立复核',p=>post('/api/policy-step',p));
      const update=()=>$('polOwner').innerHTML=serviceSelect('owner','落实责任人',Object.entries(people[f.elements.unit.value]||{}));
      f.elements.unit.onchange=update;update();
    }catch(err){reportError(err)}
  };
  for(const btn of $('serviceBody').querySelectorAll('[data-policy]'))btn.onclick=()=>policyDetails(filtered.find(x=>x.id===Number(btn.dataset.policy)));
}
function policyDetails(p){
  const actions=p.status==='待独立复核'&&p.maker!==ctx.employee&&ctx.canSupervise?['核准适用','判定不适用']:
    p.status==='待落实'&&p.owner===ctx.employee?['登记落实结果']:[];
  serviceDialog(p.name+' · '+p.status,'<p>'+safe([ctx.units[p.unit],p.number,p.effective,p.scope].join(' · '))+'</p><a target="_blank" rel="noopener noreferrer" href="'+safe(p.source)+'">查看官方原文</a>'+operationHistory(p.history),
    actions.length?serviceSelect('action','办理动作',selectOptions(actions))+serviceField('proof','复核依据或实际执行结果'):'',actions.length?'保存结果':'',v=>post('/api/policy-step',{...v,id:p.id,version:p.version}));
}

let auditPage=1;
function renderAudit(data){
  const rows=data.rows.map(r=>[safe(stamp(r.at)),safe(ctx.units[r.unit]),safe(r.name),safe(r.category),safe(r.subject),safe(r.action)]);
  $('serviceBody').innerHTML=(rows.length?serviceTable(['办理时间','服务单位','经办人','业务','事项','动作'],rows):'<p class="empty">当前范围暂无已归属的办理记录。</p>')+
    '<div class="actions"><button id="prevAudit" '+(data.page===1?'disabled':'')+'>上一页</button> 第 '+data.page+' 页 <button id="nextAudit" '+(data.more?'':'disabled')+'>下一页</button></div>';
  for(const [id,delta] of [['prevAudit',-1],['nextAudit',1]]){
    $(id).onclick=()=>{auditPage+=delta;loadService(true).catch(reportError)};
  }
}
