'use strict';

const serviceKinds=Object.keys(serviceTemplates);
services.push(...serviceKinds.map(kind=>serviceTemplates[kind].name));
const serviceKindByName=name=>serviceKinds.find(key=>serviceTemplates[key].name===name);

function serviceReviewer(job) {
  const candidate=job.service.reviewer;
  if(candidate!==job.owner&&candidate!==job.service.preparedBy)return candidate;
  return [staff[3],staff[1],staff[4]].find(p=>p!==job.owner&&p!==job.service.preparedBy);
}
function serviceAssignee(job) {
  return job.stage===1?serviceReviewer(job):job.owner;
}
function serviceStatus(job) {
  const d=job.service;
  if(job.stage===0)return d.returnReason?'退回补正':'待编制';
  if(job.stage===1)return '待独立复核';
  if(job.stage===2)return d.customerApproval?'办理中':'待企微确认办理稿';
  if(job.stage===3)return d.sent?'已发送，待客户确认':'待企微交付';
  return '已归档';
}
function visibleService(job){
  return job.service.kind!=='payroll'||[job.owner,serviceReviewer(job)].includes(actor);
}
function serviceTiles(unit=''){
  return '<div class="service-tiles">'+serviceKinds.map(key=>{
    const t=serviceTemplates[key];
    return '<button type="button" data-cmd="newService" data-id="'+E(key+'|'+unit)+'"><strong>'+E(t.name)+'</strong><small>'+E(t.result)+'</small></button>';
  }).join('')+'</div>';
}

cmd.newService=(input='')=>{
  const [kind,fromUnit]=input.split('|'),template=serviceTemplates[kind];
  need(template,'请选择业务类型');
  const unitId=fromUnit||filter;
  const eligible=units(true);
  need(eligible.length,'请先完成签约和服务分组');
  const when=template.period==='year'?F('period',template.periodLabel+'（四位数字）','text'):
    F('period',template.periodLabel,'month','',period);
  const owners=[staff[0],staff[1],staff[3]];
  if(kind==='annual')owners.push(staff[2]);
  const form=sel('unit','服务单位',[['','请选择单位'],...eligible])+when+
    '<div class="note" id="serviceScope"></div>'+F('basis','已核实的合同服务条款或补充委托依据')+F('target','该单位指定的企微接收人')+
    F('due','本单办理期限','date')+sel('owner','经办人',owners)+sel('reviewer','独立复核人',[staff[1],staff[3],staff[4]]);
  dialog('建立工单 · '+template.name,form,'建立并分派',v=>{
    need(eligible.some(([id])=>id===v.unit),'请选择已签约且已分组的单位');
    need(template.period==='year'?/^[1-9]\d{3}$/.test(v.period):/^\d{4}-(0[1-9]|1[0-2])$/.test(v.period),'请核实所属期间');
    need(v.owner!==v.reviewer,'经办人与复核人须为不同员工');
    act('分派'+template.name+' · '+v.period,v.unit,s=>{
      need(!s.jobs.some(j=>j.service?.kind===kind&&j.unit===v.unit&&j.period===v.period),'本单位本期已有此项工单，请打开原单继续办理');
      s.jobs.unshift({id:uid(),unit:v.unit,period:v.period,type:template.name,name:v.period+' · '+template.name,
        owner:v.owner,due:v.due,stage:0,service:{kind,reviewer:v.reviewer,target:v.target,basis:v.basis,version:1,revision:0,
          data:{},results:{},history:[]},trail:[now()+' '+actor+' · 建单并分派给 '+v.owner+' · 授权依据 '+v.basis]});
    });
  });
  const elements=$('form').elements;
  if(unitId)elements.unit.value=unitId;
  const proposal=()=>{
    const u=find('units',elements.unit.value);
    $('serviceScope').textContent=u?'合同 '+(u.contract||'待核实')+' · 已登记服务 '+(u.scope||'待核实'):'先选择委托单位以核对合同范围。';
    elements.owner.value=(kind==='annual'?u?.field:u?.aux)||owners[0];
    elements.reviewer.value=u?.lead||staff[1];
    if(elements.owner.value===elements.reviewer.value)elements.reviewer.value=staff[3];
    elements.target.value=u?.contact||'';
  };
  proposal();elements.unit.onchange=proposal;
};

function updateService(job,description,change) {
  const revision=job.service.revision;
  act(job.type+' · '+description,job.unit,s=>{
    const current=s.jobs.find(j=>j.id===job.id);
    need(current.service.revision===revision&&current.stage===job.stage,'记录已变更，请重新打开工单');
    need(serviceAssignee(current)===actor,'当前待办属于 '+serviceAssignee(current));
    change(current,s);
    current.service.revision++;
    current.trail.push(now()+' '+actor+' · '+description);
  });
}

function scopedEvidence(job){
  return db.docs.filter(d=>d.unit===job.unit && !d.origin && (d.data||d.archiveFile) && ['已归档','双方交接确认'].includes(d.status));
}
function dueEstimates(job){
  return db.flows.filter(f=>f.unit===job.unit&&f.est&&f.period?.slice(0,4)===job.period&&f.expected>f.invoiced)
    .map(f=>f.name+' · 未到票 '+money(f.expected-f.invoiced));
}
function serviceDataText(kind,data){
  const fields=serviceTemplates[kind].fields;
  const lines=fields.filter(([k])=>data[k]&&k!=='payroll').map(([k,label])=>label+'　'+data[k]);
  if(kind==='payroll'&&data.payroll){
    const rows=readPayroll(data.payroll);
    lines.push(payrollSummary(rows),[...payrollColumns,'实发工资'].join(' | '));
    for(const r of rows)lines.push([r.employee,r.name,...[r.gross,r.social,r.housing,r.tax,r.other,r.net].map(n=>(n/100).toFixed(2))].join(' | '));
  }
  if(kind==='income'&&data.liability!==undefined&&data.prepaid!==undefined){
    const balance=annualBalance(data);
    lines.push('按已核金额测算　'+(balance===0?'无补退差额':balance>0?'应补 '+money(balance):'应退 '+money(-balance)));
  }
  return lines.join('\n');
}
function serviceResultText(job,d=job.service){
  const spec=serviceTemplates[d.kind];
  const lines=[un(job.unit)+'　'+job.period,spec.result+' · 第 '+d.version+' 版','经办人　'+(d.preparedBy||job.owner)];
  if(d.approvedBy)lines.push('复核人　'+d.approvedBy);
  if(d.customerApproval)lines.push('办理稿确认　'+d.customerApproval);
  lines.push('',serviceDataText(d.kind,d.data));
  if(d.estimates?.length)lines.push('本年未到票事项（编制时）',...d.estimates);
  if(d.evidenceName)lines.push('归档依据　'+d.evidenceName);
  for(const [key,label] of spec.steps){
    const r=d.results[key];
    if(r)lines.push(label+'　'+r.date+'　'+r.proof+(r.outcome?'　'+r.outcome:''));
  }
  if(d.taxPayments?.length)for(const p of d.taxPayments)lines.push('补退税处理　'+p.date+'　'+money(p.amount)+'　'+p.proof);
  if(d.sent)lines.push('企微交付　'+d.sent);
  if(d.ack)lines.push('客户确认　'+d.ack);
  return lines.filter(x=>x!==undefined).join('\n');
}

function serviceHeader(job){
  const d=job.service;
  return note(un(job.unit)+' · '+job.period+' · '+serviceStatus(job)+' · 第 '+d.version+' 版')+
    '<p>'+fmt('经办 '+job.owner+' / 复核 '+serviceReviewer(job)+' / 办理期限 '+job.due)+'</p>';
}
function formValues(){
  const v=Object.fromEntries(new FormData($('form')));
  for(const k of Object.keys(v))if(typeof v[k]==='string')v[k]=v[k].trim();
  return v;
}
function saveServiceDraft(job,v,send) {
  const d=job.service, spec=serviceTemplates[d.kind];
  const data=send?checkedServiceData(d.kind,v):Object.fromEntries(spec.fields.map(([k])=>[k,v[k]||'']));
  const doc=v.evidence&&scopedEvidence(job).find(x=>x.id===v.evidence);
  need(!v.evidence||doc,'依据文件须为本单位已核验的原件');
  updateService(job,send?'编制完成，提交独立复核':'暂存底稿',j=>{
    Object.assign(j.service,{data,evidence:doc?.id||'',evidenceName:doc?.name||''});
    if(d.kind==='income')j.service.estimates=dueEstimates(j);
    if(send){j.service.preparedBy=actor;j.service.returnReason='';j.stage=1}
  });
}
cmd.saveServiceDraft=id=>{
  const job=find('jobs',id);
  need(job.stage===0,'当前阶段不可修改底稿');
  saveServiceDraft(job,formValues(),false);
};
function editService(job){
  const d=job.service,spec=serviceTemplates[d.kind];
  const form=spec.fields.map(([key,label,type])=>serviceField(key,label,type,d.data[key])).join('');
  const docs=scopedEvidence(job);
  const evidence=sel('evidence','关联本单位已核验的原件（可选）',[['','选择原件'],...docs.map(x=>[x.id,x.period+' · '+x.name])]).replace(' required','');
  const extras=d.kind==='income'?note('本年本单位未到票事项：'+(dueEstimates(job).join('；')||'工作台暂无已登记记录')):'';
  dialog(job.type,serviceHeader(job)+(d.returnReason?note('复核退回 · '+d.returnReason):'')+extras+form+evidence,'提交独立复核',v=>saveServiceDraft(job,v,true));
  const controls=$('form').elements;
  for(const [key,,type] of spec.fields)if((Array.isArray(type)||type==='staff?')&&d.data[key])controls[key].value=d.data[key];
  controls.evidence.value=d.evidence||'';
  if(d.kind==='income'||d.kind==='payroll'){
    const preview=document.createElement('p');preview.className='note';preview.setAttribute('aria-live','polite');$('fields').append(preview);
    const calculate=()=>{
      if(d.kind==='payroll'){
        if(!controls.payroll.value.trim()){preview.textContent='录入工资明细后显示本期合计。';return}
        try{preview.textContent=payrollSummary(readPayroll(controls.payroll.value))}catch(error){preview.textContent=error.message}
      }else{
        const values=formValues();
        if(!values.liability||!values.prepaid){preview.textContent='填入年度应纳税额和预缴额后显示补退差额。';return}
        try{const n=annualBalance(values);preview.textContent=n===0?'补退差额为零':(n>0?'预计应补 ':'预计应退 ')+money(Math.abs(n))}catch(error){preview.textContent=error.message}
      }
    };
    // Bind to this dialog content only; it is replaced each time a record is opened.
    for(const input of d.kind==='payroll'?[controls.payroll]:[controls.liability,controls.prepaid])input.addEventListener('input',calculate);
    calculate();
  }
  if(d.kind==='payroll'){
    const update=()=>{controls.payroll.required=controls.payrollMode.value!=='本月无发薪，已核实'};
    controls.payrollMode.onchange=update;update();
  }
  $('mf').insertAdjacentHTML('afterbegin',btn('暂存草稿','saveServiceDraft',job.id));
}
function reviewService(job){
  const d=job.service;
  const text=serviceResultText(job);
  dialog('独立复核 · '+job.type,serviceHeader(job)+'<pre class="doc">'+E(text)+'</pre>'+
    (d.evidence?btn('查看原件','file',d.evidence):'')+
    sel('decision','复核结论',[['','请选择'],'通过','退回补正'])+F('proof','复核依据或补正要求','textarea'),'保存复核结论',v=>{
      need(actor!==d.preparedBy,'须由其他员工独立复核');
      updateService(job,'复核'+v.decision+' · '+v.proof,j=>{
        j.stage=v.decision==='通过'?2:0;
        if(j.stage===2){j.service.approvedBy=actor;j.service.reviewProof=v.proof}
        else j.service.returnReason=v.proof;
      });
  });
}
function serviceStepMenu(job) {
  const d=job.service,spec=serviceTemplates[d.kind];
  const rows=spec.steps.map(([key,label,,prerequisite])=>{
    const r=d.results[key];
    const canWork=!r&&(!prerequisite||d.results[prerequisite]);
    return row('<b>'+E(label)+'</b><br>'+fmt(r?r.date+' · '+r.proof+(r.outcome?' · '+r.outcome:''):prerequisite&&!d.results[prerequisite]?'等待上一项办理完成':'待登记'),
      canWork?btn('登记结果','serviceResult',job.id+'|'+key):tag(r?'已记录':'待办理',r?'':'warn'));
  }).join('');
  dialog('办理结果 · '+job.type,serviceHeader(job)+note('客户已确认办理稿 · '+d.customerApproval)+rows+
    (d.taxPayments||[]).map(p=>row(E(p.date+' · '+p.proof),money(p.amount))).join('')+hist(job.trail));
}
function serviceFiling(job){
  const d=job.service;
  if(d.customerApproval)return serviceStepMenu(job);
  dialog('确认办理稿 · '+job.type,serviceHeader(job)+btn('下载复核稿','serviceDownload',job.id)+
    note('指定联系人 '+d.target)+F('proof','指定联系人对本版办理稿的企微确认凭据','textarea'),'登记客户确认',v=>{
      updateService(job,'客户确认了第 '+d.version+' 版办理稿',j=>{j.service.customerApproval=d.target+' · '+now()+' · '+v.proof});
  });
}

cmd.serviceResult=input=>{
  const [id,key]=input.split('|'),job=find('jobs',id),d=job.service,spec=serviceTemplates[d.kind];
  const step=spec.steps.find(x=>x[0]===key);
  need(job.stage===2&&d.customerApproval&&step&&!d.results[key],'请核对工单办理状态');
  need(!step[3]||d.results[step[3]],'请先完成上一步');
  let extra='';
  const settle=d.kind==='income'&&key==='settle';
  const expected=settle?annualBalance(d.data):0;
  const handled=(d.taxPayments||[]).reduce((n,r)=>n+r.amount,0);
  if(settle){
    const remaining=Math.abs(expected)-handled;
    extra=note(expected===0?'已核申报表无补退差额':(expected>0?'待补税':'待退／抵税')+' '+money(remaining))+
      (remaining>0?amt('amount','本次实际处理金额（元）',remaining/100):'');
  }
  if(d.kind==='payroll')extra+=sel('outcome','办理情况',[['','请选择'],'已办理','本期不涉及，已核实']);
  dialog(step[1],serviceHeader(job)+extra+F('date','实际办理日期','date','',day())+F('proof',step[2],'textarea'),'登记正式结果',v=>{
    need(v.date<=day(),'实际办理日期不能在未来');
    if(step[3])need(v.date>=d.results[step[3]].date,'结果日期早于对应申报日期');
    const amount=settle&&expected!==0?serviceMoney(v.amount):0;
    if(settle&&expected!==0){
      need(amount>0&&amount<=Math.abs(expected)-handled,'本次处理金额须为正数且不能超过待处理余额');
      need(!d.taxPayments?.some(r=>r.proof===v.proof),'同一补退税凭据已登记');
    }
    updateService(job,step[1]+' · '+v.proof,j=>{
      const cur=j.service;
      if(settle&&expected!==0){
        (cur.taxPayments??=[]).push({date:v.date,amount,proof:v.proof,actor});
        if(handled+amount<Math.abs(expected))return;
      }
      cur.results[key]={date:v.date,proof:v.proof,outcome:v.outcome||'',actor};
      if(spec.steps.every(([k])=>cur.results[k]))j.stage=3;
    });
  });
};
function deliverService(job){
  const d=job.service;
  const sent=!!d.sent;
  const explanation=sent?note('已交付　'+d.sent):note('企微指定接收人　'+d.target);
  dialog(sent?'登记客户签收':'交付 · '+job.type,serviceHeader(job)+explanation+btn('下载交付文书','serviceDownload',job.id)+
    (d.kind==='payroll'?btn('下载工资明细 CSV','salaryDownload',job.id):'')+
    F('proof',sent?'客户确认人、确认内容及企微回复凭据':'发送给指定接收人的企微凭据','textarea'),
    sent?'确认并归档':'登记企微已发送',v=>{
      updateService(job,sent?'登记客户确认并归档':'登记企微发送',(j,state)=>{
        const cur=j.service;
        if(sent){
          cur.ack=now()+' · '+v.proof;j.stage=4;
          if(cur.kind==='intake'&&cur.data.issues!=='无'&&!cur.issueJob){
            const followId=uid();cur.issueJob=followId;
            state.jobs.unshift({id:followId,unit:j.unit,period:j.period,type:'接账遗留事项',name:'接账遗留 · '+cur.data.issues.slice(0,65),
              owner:cur.data.issueOwner,due:cur.data.issueDue,stage:1,parentJob:j.id,
              trail:[now()+' '+actor+' · 首次交接清册移交跟进 · '+cur.data.issues]});
          }
        }
        else cur.sent=cur.target+' · '+now()+' · '+v.proof;
      });
  });
}
function openClientService(job){
  const d=job.service,allowed=visibleService(job);
  if(job.stage===4||serviceAssignee(job)!==actor){
    let info=serviceHeader(job);
    if(allowed){
      info+=note('合同或委托依据　'+d.basis)+(d.approvedBy?btn('下载办理文书','serviceDownload',job.id):'')+
        (d.kind==='payroll'&&d.approvedBy?btn('下载工资明细 CSV','salaryDownload',job.id):'')+hist(job.trail);
      if(d.issueJob)info+=btn('查看遗留事项跟进','jobstep',d.issueJob);
      for(const version of d.history)if(version.approvedBy)info+=btn('下载第 '+version.version+' 版','serviceDownload',job.id+'|'+version.version);
      if(d.kind==='annual'&&job.stage===4&&actor===job.owner)info+=btn('登记年报更正','serviceRevise',job.id);
    }
    return dialog(job.type,info+(job.stage<4?note('下一步由 '+serviceAssignee(job)+' 办理。'):''));
  }
  if(job.stage===0)return editService(job);
  if(job.stage===1)return reviewService(job);
  if(job.stage===2){
    serviceFiling(job);
    if(!Object.keys(d.results).length)$('fields').insertAdjacentHTML('beforeend',btn('返回修改办理稿','serviceRevise',job.id));
    return;
  }
  return deliverService(job);
}
cmd.serviceRevise=id=>{
  const job=find('jobs',id),d=job.service;
  const archived=job.stage===4&&d.kind==='annual';
  need(actor===job.owner&&(archived||job.stage===2&&!Object.keys(d.results).length),'请核对可修订的版本和当前办理人');
  dialog(archived?'更正已公示年报':'修改办理稿',serviceHeader(job)+F('proof','修订原因与依据','textarea')+
    F('due','本次办理期限','date','',job.due),'保留原版并修订',v=>{
      updateService(job,'开始第 '+(d.version+1)+' 版 · '+v.proof,j=>{
        const cur=j.service;
        const {history,...snapshot}=cur;
        history.push(structuredClone(snapshot));
        Object.assign(cur,{version:cur.version+1,preparedBy:'',approvedBy:'',reviewProof:'',customerApproval:'',results:{},
          taxPayments:[],sent:'',ack:'',returnReason:v.proof});
        j.stage=0;j.due=v.due;
      });
  });
};
cmd.serviceDownload=input=>{
  const [id,version]=input.split('|'),job=find('jobs',id);
  need(visibleService(job),'工资明细由本单经办或复核人员查看');
  const d=version?job.service.history.find(old=>String(old.version)===version):job.service;
  need(d?.approvedBy,'请先完成独立复核');
  const text=serviceResultText(job,d);
  download(un(job.unit)+'-'+job.period+'-'+serviceTemplates[d.kind].result+'-V'+d.version+'.txt','\uFEFF'+text);
};
cmd.salaryDownload=id=>{
  const job=find('jobs',id),d=job.service;
  need(d.kind==='payroll'&&visibleService(job)&&d.approvedBy,'请由本单经办或复核人员下载已复核工资表');
  const rows=d.data.payroll?readPayroll(d.data.payroll):[];
  const csvCell=value=>'"'+String(value).replace(/^(?=[=+@\-\t\r])/,"'").replaceAll('"','""')+'"';
  const lines=[[...payrollColumns,'实发工资'],...rows.map(r=>[r.employee,r.name,...[r.gross,r.social,r.housing,r.tax,r.other,r.net].map(n=>(n/100).toFixed(2))])];
  download(un(job.unit)+'-'+job.period+'-工资核算表.csv','\uFEFF'+lines.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');
};


