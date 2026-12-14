'use strict';

const jobTypes=['工商注册','工商变更','工商注销'];
const jobPrompts={
  '确认需求':'客户要求、时限、材料清单及企微确认记录',
  '核验材料':'已核验的材料、补件结果及对应原件位置',
  '登记提交':'提交机关、材料及提交凭据',
  '登记受理':'受理日期、回执编号及企微告知记录',
  '登记领证或结果':'领到的证照、通知书或证明及编号',
  '登记成果交付':'实际接收人、送达方式、纸质成果及交付凭据',
  '登记客户签收':'实际签收人、时间与客户确认凭据',
  '归档全套资料':'客户档案编号或全套资料存放位置',
  '改派':'改派原因和交接说明'
};
function operationHistory(events){
  return events?.length?'<details><summary>办理留痕 · '+events.length+' 条</summary>'+events.map(x=>'<p>'+safe(stamp(x.at)+' · '+x.name+' · '+x.action+' · '+x.proof)+'</p>').join('')+'</details>':'';
}
let fieldBoard, fieldLoad=0;
function loadJobPage(){
  const requests=[];
  if(!$('orderSection').hidden)requests.push(loadInvoices());
  if(!$('registrationSection').hidden||!$('specialSection').hidden)requests.push(loadField());
  return Promise.all(requests);
}
async function loadField(){
  const seq=++fieldLoad;
  const [data,special]=await Promise.all([api('/api/field-jobs'),$('specialSection').hidden?null:api('/api/special-jobs')]);
  if(seq!==fieldLoad||$('invoicePane').hidden)return;
  fieldBoard=data;
  if(special&&!$('specialSection').hidden)specialtyTable(special);
  if($('registrationSection').hidden)return;
  const jobs=data.jobs.filter(j=>!selectedUnit()||selectedUnit()===j.unit);
  $('fieldList').innerHTML=jobs.length?serviceTable(['客户单位','工商事项','经办人','约定时限','下一步','办理'],jobs.map(j=>[
    safe(ctx.units[j.unit]),safe(j.kind+' · '+j.subject),safe(j.ownerName),safe(j.due),safe(j.next),
    '<button data-field="'+j.id+'">'+safe(j.owner===ctx.employee&&j.next!=='已归档'?j.next:'查看工单')+'</button>'])):'<p class="empty">当前范围暂无工商委托。选择上方的业务类型即可建单。</p>';
}
function newField(kind){
  const token=crypto.randomUUID();
  const form=serviceDialog('新建'+kind+'工单','',serviceSelect('unit','服务单位',[['','请选择单位'],...Object.entries(ctx.units)],selectedUnit())+
    serviceField('subject','委托事项')+serviceField('due','约定办理期限','date')+'<div id="fieldOwner"></div>'+serviceField('proof','企微委托记录或需求来源'),
    '创建工单',p=>post('/api/field-jobs',{...p,kind,token}));
  const owners=()=>{
    const unit=form.elements.unit.value, options=Object.entries(fieldBoard?.owners[unit]||{}).filter(([id])=>ctx.canSupervise||id===ctx.employee);
    $('fieldOwner').innerHTML=serviceSelect('owner','实际经办人',options,ctx.employee);
  };
  form.elements.unit.onchange=owners;owners();
}
function fieldDetails(j,board){
  const actions=[];
  if(j.next!=='已归档'&&j.owner===ctx.employee)actions.push(j.next);
  if(j.next!=='已归档'&&ctx.canSupervise&&Object.keys(board.owners[j.unit]).some(k=>k!==j.owner))actions.push('改派');
  const clientEvents=j.events.filter(e=>['确认需求','登记提交','登记受理','登记领证或结果','登记成果交付'].includes(e.action));
  const clientSide=clientEvents.length?'<section><h3>客户进度告知</h3>'+clientEvents.map(e=>{
    const m=e.message, status=m?(m.ack_by?'客户已确认':'已发送'):'待告知客户';
    const label=m?'登记客户确认':'登记发送';
    return '<p>'+safe(e.action+' · '+status)+(m?' · '+safe(m.recipient+' · '+m.sent_proof+(m.ack_proof?' · '+m.ack_proof:'')):'')+
      (!m?.ack_by&&[j.owner,j.creator].includes(ctx.employee)?' <button data-client-event="'+e.id+'">'+label+'</button>':'')+'</p>';
  }).join('')+'</section>':'';
  const header='<p>'+safe([ctx.units[j.unit],j.subject,j.ownerName,j.due].join(' · '))+'</p>'+operationHistory(j.events)+clientSide;
  const form=serviceDialog(j.kind+' · '+j.next,header,actions.length?serviceSelect('action','办理动作',selectOptions(actions))+'<div id="stepInput"></div>':'',
    actions.length?'保存办理记录':'',p=>post('/api/field-jobs',{...p,id:j.id,unit:j.unit,version:j.version}));
  for(const btn of $('details').querySelectorAll('[data-client-event]'))btn.onclick=()=>{
    const action=btn.textContent;
    serviceDialog(action,'<p>'+safe(ctx.units[j.unit]+' · '+j.kind)+'</p>',(action==='登记发送'?serviceField('recipient','实际接收群或接收人'):'')+
      serviceField('proof',action==='登记发送'?'企微实际发送时间与凭据':'客户实际确认人、时间与回复凭据'),'保存沟通记录',
      p=>post('/api/field-message',{...p,event:Number(btn.dataset.clientEvent),action}));
  };
  if(!form)return;
  const show=()=>{
    const action=form.elements.action.value;
    $('stepInput').innerHTML=(action==='改派'?serviceSelect('owner','接手员工',Object.entries(board.owners[j.unit]).filter(([id])=>id!==j.owner)):'')+serviceField('proof',jobPrompts[action]);
  };
  form.elements.action.onchange=show;show();
}
$('fieldNew').onclick=e=>{
  const kind=e.target.closest('button')?.dataset.kind;
  if(kind)api('/api/field-jobs').then(data=>{fieldBoard=data;newField(kind)}).catch(reportError);
};
$('fieldList').onclick=e=>{
  const id=e.target.closest('button')?.dataset.field;
  if(id)fieldDetails(fieldBoard.jobs.find(j=>j.id===Number(id)),fieldBoard);
};

function canBill(c){return ['已签归档','历史已签合同'].includes(c.flow.status)}
function contractAction(c){
  const f=c.flow;
  if(f.status==='待补拟签稿'&&c.actor===ctx.employee)return '补传拟签稿';
  if(f.status==='待补签署原件'&&ctx.canSupervise&&!ctx.canApprove)return '补传签署原件';
  if(f.status==='待总经理审批'&&ctx.canApprove&&c.actor!==ctx.employee)return '审批合同';
  if(f.status==='待签署'&&ctx.canSupervise&&!ctx.canApprove)return '签署归档';
  if(f.status==='已退回'&&c.actor===ctx.employee)return '修订并重提';
  return '查看合同';
}
function contractDetails(c){
  const f=c.flow, action=contractAction(c);
  const header=contractHeader(c)+'<p>'+safe('拟定人 '+c.makerName+' · '+f.status+' · 起算日 '+c.signed_from)+'</p><p>'+
    safe('零申报月费 '+yuan(c.zero_fee)+' · '+(c.template==='固定计费'?'有业务月费 '+yuan(c.active_fee):c.category))+'</p>'+
    (c.draftName?'<p><a href="/api/contract-draft/'+c.id+'">下载拟签合同 · '+safe(c.draftName)+'</a></p>':'')+
    (f.scope?'<p>'+safe(f.scope)+'</p>':'')+(f.method?'<p>'+safe(f.method+' · '+f.signed+' · '+f.ref)+'</p>':'')+
    (f.digest?'<a href="/api/contract-original/'+c.id+'">下载签署原件 · '+safe(f.filename)+'</a>':'')+
    (f.status==='待补拟签稿'?'<p class="ownership-warning">拟定人补传 PDF 后，合同才会提交总经理审批。</p>':'')+
    (f.status==='待补签署原件'?'<p class="ownership-warning">仅登记签署信息。主管会计补传签署原件并归档后才能计费。</p>':'')+operationHistory(f.events);
  if(action==='审批合同')return serviceDialog(action,header,serviceSelect('action','审批决定',selectOptions(['通过','退回']))+serviceField('proof','审批意见'),'提交审批决定',p=>post('/api/contract-review',{...p,contract:c.id,version:f.events.at(-1).id}));
  if(action==='修订并重提'||action==='补传拟签稿')return contractForm(c);
  if(action==='签署归档'||action==='补传签署原件'){
    const form=serviceDialog(action,header,contractMode(true,action==='补传签署原件')+
      serviceSelect('method','本份合同签署方式',selectOptions(['纸质签署','电子签署']),f.method)+
      serviceField('signed','实际签署日','date',f.signed||'')+serviceField('ref','纸质原件存放处或电子签署流水号','text',f.ref||'')+
      '<div data-contract-upload>'+sandboxSample(true)+'<label>正式签署文件（PDF、JPG 或 PNG，最多 20 MB）<input type="file" name="original" accept=".pdf,.png,.jpg,.jpeg" required></label></div>','保存签署原件',async p=>{
      const info={contract:c.id,version:f.events.at(-1).id,method:p.method,signed:p.signed,ref:p.ref};
      if(p.attachmentMode==='manual')return post('/api/contract-manual-sign',info);
      const file=p.original;
      if(!file.size||file.size>20*1024*1024)throw Error('请选择 20 MB 以内的签署文件');
      const meta={...info,filename:file.name};
      await api('/api/contract-sign',{method:'POST',headers:{'X-Intake':'1','X-File-Meta':encodeURIComponent(JSON.stringify(meta))},body:file});
    });
    bindContractMode(form,true);
    return form;
  }
  serviceDialog('合同档案',header,'','');
}
function adjustment(c,b,r){
  const header=contractHeader(c)+'<p>'+safe(b.period+' · 到期 '+b.due+' · 未收 '+yuan(b.unpaid))+'</p>';
  if(r){
    const decision=ctx.canApprove&&r.status==='待总经理审批';
    const detail='<p>'+safe(r.kind+' · '+(r.kind==='减免'?yuan(r.amount):r.old_due+' → '+r.new_due)+' · '+r.status)+'</p><p>'+safe('申请人 '+r.makerName+' · '+r.note)+'</p>'+
      (r.reviewer?'<p>'+safe('审批人 '+r.reviewName+' · '+r.review_note)+'</p>':'');
    return serviceDialog(r.kind+'申请',header+detail,decision?serviceSelect('action','审批决定',selectOptions(['通过','退回']))+serviceField('proof','审批意见'):'',
      decision?'提交审批决定':'',p=>post('/api/fee-request',{...p,id:r.id}));
  }
  const form=serviceDialog('申请减免或缓交',header,serviceSelect('kind','申请类型',selectOptions(['减免','缓交']))+
    '<div id="adjustValue"></div>'+serviceField('proof','申请原因及依据'),'提交总经理审批',p=>post('/api/fee-request',{...p,bill:b.id}));
  const update=()=>$('adjustValue').innerHTML=form.elements.kind.value==='减免'?serviceField('amount','申请减免金额（元）','number'):serviceField('due','申请延至','date');
  form.elements.kind.onchange=update;update();
}
function contractList(data,approval){
  const cs=data.contracts.filter(c=>!selectedUnit()||selectedUnit()===c.unit);
  const list=approval?cs.filter(c=>c.flow.status==='待总经理审批'):cs;
  const rows=list.map(c=>[safe(ctx.units[c.unit]),safe(c.code),safe(c.template),safe(c.makerName),safe(c.flow.status),
    '<button data-contract="'+c.id+'">'+contractAction(c)+'</button>'+(c.flow.status==='已签归档'&&!c.onboarding&&ctx.canSupervise&&!ctx.canApprove?' <button data-onboard="'+c.id+'">登记入群交接</button>':'')]);
  const units=Object.entries(ctx.units).filter(([id])=>!selectedUnit()||selectedUnit()===id);
  const clients=approval?'':'<section class="ledger"><h2>我的服务单位</h2>'+serviceTable(['单位','企微服务群','合同数','客户进度'],units.map(([id,name])=>[
    safe(name),safe(Object.values(ctx.groups).filter(g=>g.units.includes(id)).map(g=>g.name).join('、')),String(cs.filter(c=>c.unit===id).length),
    '<button data-progress="'+safe(id)+'">查看本月进度</button>']))+'</section>';
  let html=clients+'<section class="ledger"><h2>'+(approval?'待审批合同':'服务合同')+'</h2>'+(rows.length?serviceTable(['单位','合同编号','计费方式','拟定人','状态','操作'],rows):'<p class="empty">'+(approval?'暂无合同待审批。':'当前范围尚无合同。')+'</p>')+'</section>';
  if(approval){
    const requests=cs.flatMap(c=>c.bills.flatMap(b=>b.requests.map(r=>[safe(ctx.units[c.unit]),safe(c.code+' · '+b.period),safe(r.kind),safe(r.kind==='减免'?yuan(r.amount):r.new_due),safe(r.status),'<button data-request="'+r.id+'">'+(ctx.canApprove&&r.status==='待总经理审批'?'审批申请':'查看记录')+'</button>'])));
    html+='<section class="ledger"><h2>减免与缓交申请</h2>'+(requests.length?serviceTable(['单位','账单','事项','申请金额或日期','状态','操作'],requests):'<p class="empty">暂无申请。服务小组可在未结清账单旁发起。</p>')+'</section>';
  }
  $('serviceBody').innerHTML=html;
  $('serviceBody').onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.progress){$('unitFilter').value=b.dataset.progress;sessionStorage.setItem('yf-scope',ctx.units[b.dataset.progress]);location.hash='monthly';return}
    for(const c of cs){
      if(Number(b.dataset.onboard)===c.id){
        const rooms=Object.entries(ctx.groups).filter(([,g])=>g.units.includes(c.unit)).map(([id,g])=>[id,g.name]);
        return serviceDialog('登记入群交接',contractHeader(c),serviceSelect('room','服务群',rooms)+serviceField('contact','双方对接人')+serviceField('window','约定响应时效')+serviceField('proof','已在企微确认的群消息或凭据'),'登记交接',p=>post('/api/contract-onboarding',{...p,contract:c.id}));
      }
      if(Number(b.dataset.contract)===c.id)return contractDetails(c);
      for(const bill of c.bills){const r=bill.requests.find(x=>x.id===Number(b.dataset.request));if(r)return adjustment(c,bill,r)}
    }
  };
}
async function operationTask(t){
  if(t.kind==='seal'){
    const board=await api('/api/seals'), seal=board.seals.find(s=>s.id===t.key);
    if(seal?.pending===ctx.employee)sealReceive(seal,board.people[seal.unit]);else await home();
    return true;
  }
  if(t.kind==='special'){const [b,people]=await Promise.all([api('/api/special-jobs'),api('/api/field-jobs')]);fieldBoard=people;const j=b.jobs.find(x=>x.id===t.key);if(j)specialDetail(j,b.types);return !!j}
  if(t.kind==='policy'){const p=(await api('/api/policy')).find(x=>x.id===t.key);if(p)policyDetails(p);return !!p}
  if(t.kind==='control'){const r=(await api('/api/control-board')).risks.find(r=>r.id===t.key);if(r)controlDetail(r);return !!r}
  if(t.kind==='field'){const board=await api('/api/field-jobs');const j=board.jobs.find(x=>x.id===t.key);if(j)fieldDetails(j,board);return true}
  if(t.kind==='setlist'){$('unitFilter').value=t.unit;$('focusMonth').value=t.period;scopeName();itemDialog();return true}
  if(t.kind==='collect'){$('month').value=t.period;$('unitFilter').value=t.unit;location.hash='docs';return true}
  if(!['contract','adjust','notice'].includes(t.kind))return false;
  const data=await api('/api/fee-ledger');
  for(const c of data.contracts){
    if(t.kind==='contract'&&c.id===t.key){feeData=data;contractDetails(c);return true}
    for(const b of c.bills){
      if(t.kind==='notice'&&b.id===t.key){paymentNotice(c,b);return true}
      const r=b.requests.find(x=>t.kind==='adjust'&&x.id===t.key);if(r){adjustment(c,b,r);return true}
    }
  }
  return false;
}
function homeShortcuts(){
  const options=ctx.canApprove?[['approvals','审批合同、减免或缓交'],['billing','确认到账'],['monthly','查看客户进度'],['registrations','查看工商工单']]:
    ctx.canSupervise?[['registrations','分派工商工单'],['docs','确认资料归属'],['monthly','复核账务与跟进缺件'],['billing','确认到账'],['contracts','拟定与归档合同']]:
    ctx.role==='主办会计'?[['monthly','编制财务成果月报'],['docs','确认资料归属'],['invoice-orders','办理受托开票'],['billing','起草服务费账单']]:
    [['docs','收取本月资料'],['monthly','提交账务或登记申报回执'],['registrations','办理工商工单'],['contracts','拟定服务合同']];
  $('quickActions').innerHTML=options.map(([hash,label])=>'<a class="quick-link" href="#'+hash+'">'+label+'</a>').join('');
}


function sandboxSample(signed=false){
  if(!ctx.testSamples)return '';
  const name=signed?'YF-QA-SIGNED.pdf':'YF-QA-DRAFT.pdf';
  return '<p><a download="'+safe(name)+'" href="/api/sample/'+encodeURIComponent(name)+'">下载本机测试群专用虚构样张</a></p>';
}
function contractMode(signed,supplement){
  if(!ctx.manualEnabled||supplement)return '';
  const note=signed?'先留存签署信息，补传原件并归档后才能计费。':'先保存合同要点和拟签稿线索，补传 PDF 后再提交总经理审批。';
  return '<fieldset class="flow-costs"><legend>'+(signed?'签署原件':'拟签合同')+'</legend>'+
    '<div class="risk-decisions"><label class="report-choice"><input type="radio" name="attachmentMode" value="file" checked>上传文件</label>'+
    '<label class="report-choice"><input type="radio" name="attachmentMode" value="manual">手动录入</label></div>'+
    '<small data-contract-manual hidden>'+note+'</small></fieldset>';
}
function bindContractMode(form,signed){
  const fileButton=form.querySelector('[type=submit]'),fileLabel=fileButton.textContent;
  for(const radio of form.querySelectorAll('[name=attachmentMode]'))radio.onchange=()=>{
    const manual=form.elements.attachmentMode.value==='manual';
    for(const panel of form.querySelectorAll('[data-contract-upload],[data-contract-manual]')){
      panel.hidden=panel.hasAttribute('data-contract-upload')?manual:!manual;
      for(const input of panel.querySelectorAll('input'))input.disabled=panel.hidden;
    }
    fileButton.textContent=manual?(signed?'保存签署信息，待补原件':'保存要点，待补拟签稿'):fileLabel;
  };
}
function draftFileField(supplement){
  const manual=ctx.manualEnabled&&!supplement?'<div data-contract-manual hidden><label>拟签稿来源或存放线索<input required disabled name="draftLocation" maxlength="500" placeholder="如：客户经办人提供纸质稿，待扫描"></label></div>':'';
  return manual+'<div data-contract-upload>'+sandboxSample()+'<label>拟签合同 PDF（最多 20 MB）<input required type="file" name="draftFile" accept=".pdf"></label></div>';
}
async function submitDraft(path,data){
  const {draftFile,attachmentMode,...fields}=data;
  if(attachmentMode==='manual')return post('/api/contract-manual-draft',fields);
  if(!draftFile?.size||draftFile.size>20*1024*1024)throw Error('请选择 20 MB 以内的拟签文件');
  return api(path,{method:'POST',headers:{'X-Intake':'1','X-File-Meta':encodeURIComponent(JSON.stringify({...fields,filename:draftFile.name}))},body:draftFile});
}
function monthlyButton(plan){
  const own=plan.owner===ctx.employee,review=plan.reviewer===ctx.employee;
  if(plan.stage==='待复核'&&review&&ctx.canSupervise)return '复核账务';
  if(own){
    const names={'待办理':'提交账务复核','待申报':'登记申报回执','待交付':'查看申报记录','已交付':'查看交付记录'};
    if(names[plan.stage])return names[plan.stage];
  }
  return '查看进度与记录';
}
function billTools(b){
  let tools='';
  if(b.unpaid>0){
    tools+=' <button data-notice="'+b.id+'">缴费通知与发送登记</button>';
    if(!ctx.canApprove&&!b.requests.some(r=>r.status==='待总经理审批'))tools+=' <button data-adjust="'+b.id+'">申请减免／缓交</button>';
  }else if(b.notices.length){tools+=' <button data-notice="'+b.id+'">查看缴费通知记录</button>'}
  for(const r of b.requests)tools+=' <button data-request="'+r.id+'">'+safe(r.kind+' · '+r.status)+'</button>';
  return tools;
}
function paymentNotice(c,b){
  const title=b.overdue?'逾期缴费通知书':'服务费缴费通知书';
  const discounted=c.template==='标准计费'&&JSON.parse(b.inputs).activity==='有经营业务';
  const prefix=[ctx.units[c.unit]+'：',title,'合同 '+c.code+'　服务月份 '+b.period,...(discounted?[contractDiscount(c)+'（本期代理费已按约定折算）']:[]),'本期应收 '+yuan(b.amount)+'，已批准减免 '+yuan(b.waived)+'，尚需支付 '+yuan(b.unpaid)+'。','约定缴费日 '+b.due+'。'].join('\n');
  const history=b.notices.map(n=>'<p>'+safe(stamp(n.at)+' · '+n.actorName+' 发给 '+n.recipient+' · '+yuan(n.unpaid)+' · '+n.channel+' · '+n.proof)+'</p>').join('');
  const header=contractHeader(c)+(history?'<details open><summary>企微发送记录</summary>'+history+'</details>':'');
  if(!b.unpaid)return serviceDialog('缴费通知记录',header,'','');
  const form=serviceDialog(title,header,serviceField('channel','收款账户与缴费渠道（按合同填写）')+
    '<label>发给客户的通知<textarea name="body" readonly rows="6"></textarea></label><button type="button" id="copyBill">复制缴费通知</button>'+
    serviceField('recipient','实际企微接收人或服务群')+serviceField('proof','发送完成后的企微消息时间或凭据'),
    '登记已发送',p=>post('/api/bill-notice',{bill:b.id,unpaid:b.unpaid,due:b.due,channel:p.channel,recipient:p.recipient,proof:p.proof}));
  const preview=()=>form.elements.body.value=prefix+'\n缴费渠道及账户：'+(form.elements.channel.value||'请按合同填写');
  form.elements.channel.oninput=preview;preview();
  $('copyBill').onclick=async()=>{
    if(!form.elements.channel.reportValidity())return;
    try{await navigator.clipboard.writeText(form.elements.body.value);$('copyBill').textContent='已复制，发送后登记'}
    catch{form.elements.body.select();$('copyBill').textContent='已选中，可手动复制'}
  };
}

