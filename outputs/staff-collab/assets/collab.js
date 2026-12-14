'use strict';
const checklistByMonth=new Map();
let demoFiles=[],homeRequest=0,lastHome='';
function changedHome(period,unit,records){
  const next=JSON.stringify([period,unit,records]);
  if(next===lastHome)return false;
  lastHome=next;return true;
}
const stamp=at=>new Date(at).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const selectedUnit=()=>$('unitFilter').value;
function inUnit(row) {
  const u=selectedUnit();
  return !u || (row.status==='待确认'?ctx.groups[row.room].units.includes(u):row.unit===u);
}
async function loadChecklist(period){
  if(!/^\d{4}-\d{2}$/.test(period))return;
  const records=await api('/api/checklist?period='+encodeURIComponent(period));
  checklistByMonth.set(period,records);
}
function itemOptions(draft){
  const list=(checklistByMonth.get(draft.period)||[]).filter(r=>r.unit===draft.unit);
  return '<option value="">请选择应交项目</option>'+choices([...list.map(r=>[String(r.id),r.label]),['extra','补充资料（不抵扣缺件）']],draft.item);
}
async function showDemoPicker(){
  if(ctx.testSamples){
    demoFiles=await Promise.all(Object.entries(ctx.testSamples).map(async ([name,expected])=>{
      const res=await fetch('/api/sample/'+encodeURIComponent(name));
      if(!res.ok)throw new Error('演练原件暂不可用');
      const buffer=await res.arrayBuffer();
      const digest=await crypto.subtle.digest('SHA-256',buffer);
      const hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
      if(hex!==expected)throw new Error('演练原件校验不符');
      return new File([buffer],name,{type:'application/pdf'});
    }));
  }else{
  const entries=ctx.groups[$('room').value].units;
  demoFiles=entries.map((id,index)=>{
    const label=index?'服务合同':'销售发票';
    return new File(['隔离样例，无实际交易。\n'+ctx.units[id]+'\n'+label],ctx.units[id].slice(0,4)+'-'+label+'.txt');
  });
  demoFiles.push(new File(['隔离样例，归属待核对。'],'未注明单位的附件.txt'));
  }
  $('details').innerHTML='<h2>演练会话选件</h2><p>'+safe(ctx.groups[$('room').value].name)+'</p>'+
    demoFiles.map((f,i)=>'<label class="sample-line"><input type="checkbox" data-sample value="'+i+'"> '+safe(f.name)+safe(({'YF-QA-A-01.pdf':' · 青禾商贸采购合同','YF-QA-B-02.pdf':' · 青禾咨询服务合同'})[f.name]||'')+'</label>').join('')+
    '<p class="muted">所选虚构原件仅送入本机隔离台账。</p><button data-demo-import class="primary">导入所选文件</button>';
  $('detail').showModal();
}
function metric(title,value){return '<div class="metric"><span>'+safe(title)+'</span><strong>'+safe(value)+'</strong></div>'}
function logEntry(file){
  return '<div>'+safe(file.name)+'<small>收件 '+safe(file.sender)+' · '+safe(stamp(file.received))+'</small><small>'+(file.reviewer==='系统自动归档'?'':'确认 ')+safe(file.reviewer)+' · '+safe(stamp(file.confirmed_at))+'</small>'+(file.checkedBy && file.checkedBy!==file.reviewer?'<small>核对项目 '+safe(file.checkedBy)+' · '+safe(stamp(file.checkedAt))+'</small>':'')+'</div>';
}
function boardUnit(unit){
  const missing=unit.items.filter(i=>!i.files.length);
  const seen=new Set(unit.items.flatMap(i=>i.files.map(f=>f.id)));
  const extras=unit.files.filter(f=>!seen.has(f.id));
  const rows=unit.items.map(i=>'<tr><td>'+safe(i.label)+(ctx.canSupervise?'<br><button data-repeat="'+i.id+'" data-enabled="'+(i.recurring?0:1)+'">'+(i.recurring?'取消每月收取':'设为每月收取')+'</button>':'')+'</td><td class="'+(i.files.length?'check-done':'check-missing')+'">'+(i.files.length?'已收齐':'待补')+'</td><td>'+safe(i.ownerName)+'</td><td>'+(i.files.length?i.files.map(logEntry).join(''):'等待收件')+'</td></tr>').join('');
  return '<section class="unit" data-company="'+safe(unit.id)+'"><div class="unit-title"><h3>'+safe(unit.name)+'</h3><span class="unit-status '+(missing.length?'missing':'')+'">'+(!unit.items.length?'本月未设清单':missing.length?'尚缺 '+missing.length+' 项':'已交齐')+'</span></div>'+
    (rows?'<div class="sheet-scroll"><table class="sheet"><thead><tr><th>应交资料</th><th>状态</th><th>跟进人</th><th>原件与办理人</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted">为本单位添加应交项目后即可统计缺件。</p>')+
    (extras.length?'<details><summary>其他已归档资料 · '+extras.length+' 份</summary>'+extras.map(logEntry).join('')+'</details>':'')+'</section>';
}
function docRows(list){
  return list.slice(0,8).map(r=>'<div class="todo-row"><div><strong>'+safe(r.name)+'</strong><small>'+safe(ctx.groups[r.room].name)+' · '+safe(r.senderName)+' · '+safe(stamp(r.received))+'</small></div><span class="label '+(r.status==='待确认'?'pending':'')+'">'+safe(r.status)+'</span></div>').join('')||'<p class="empty">此月份暂无办理记录。</p>';
}
async function home(){
  const ticket=++homeRequest;
  const period=$('focusMonth').value;
  if(!period||!ctx||$('overview').hidden)return;
  const u=selectedUnit();
  const [tasks,manual]=await Promise.all([api('/api/tasks'),ctx.manualEnabled?api('/api/manual-intake'):[]]);
  const hand=manual.filter(x=>x.period===period&&inUnit(x)&&x.status!=='已作废');
  if(ticket!==homeRequest||$('overview').hidden)return;
  renderTasks(tasks,u);
  if(ctx.canApprove){
    const ledger=await api('/api/fee-ledger');
    if(ticket!==homeRequest||$('overview').hidden)return;
    const cs=ledger.contracts.filter(c=>!u||c.unit===u);
    const overdue=cs.reduce((total,c)=>total+c.overdue,0);
    $('executiveBoard').hidden=false;
    $('executiveBoard').innerHTML='<section class="ledger"><h2>经营与审批</h2><div class="metrics">'+
      metric('合同待批',cs.filter(c=>c.flow.status==='待总经理审批').length)+metric('减免或缓交待批',tasks.filter(t=>t.kind==='adjust'&&(!u||t.unit===u)).length)+metric('逾期未收',yuan(overdue))+'</div></section>';
  }
  if(ctx.canSupervise){
    const data=await api('/api/overview?period='+period);
    if(ticket!==homeRequest||!changedHome(period,u,[data,hand]))return;
    const units=data.units.filter(c=>!u||c.id===u);
    const items=units.flatMap(c=>c.items);
    const pending=Object.entries(data.pending).filter(([room])=>!u||ctx.groups[room].units.includes(u));
    $('metrics').innerHTML=metric('已有清单的单位',units.filter(c=>c.items.length).length+' / '+units.length)+metric('尚缺应交项目',items.filter(i=>!i.files.length).length)+metric('群内待确认文件',pending.reduce((n,[,v])=>n+v,0));
    $('homeBody').innerHTML=monthlyTable(units,period)+'<div class="board-tools"><h2>单位交接进度</h2><button id="newItem">添加应交项目</button></div>'+
      (pending.length?'<p class="muted">待确认按群单列 · '+pending.map(([room,n])=>safe(ctx.groups[room].name)+' '+n+' 份').join('、')+'</p>':'')+units.map(boardUnit).join('');
    for(const c of units){
      const box=[...$('homeBody').querySelectorAll('[data-company]')].find(x=>x.dataset.company===c.id);
      const entries=hand.filter(x=>x.unit===c.id&&x.status==='待补原件');
      if(box&&entries.length)box.insertAdjacentHTML('beforeend','<p class="manual-home check-missing">手填待补原件 · '+
        entries.map(x=>safe([x.name,x.senderName+' 录入',x.reviewName+' 确认'].join(' / '))).join('、')+'</p>');
    }
    attachMonthly($('homeBody'),units,period);
    $('newItem').onclick=itemDialog;
    for(const b of $('homeBody').querySelectorAll('[data-repeat]'))b.onclick=async()=>{
      try{b.disabled=true;await post('/api/collection-template',{item:Number(b.dataset.repeat),enabled:b.dataset.enabled==='1'});await home()}catch(e){reportError(e);b.disabled=false}
    };
  }else{
    const docs=await api('/api/documents');
    if(ticket!==homeRequest||!changedHome(period,u,[docs,hand]))return;
    const my=docs.filter(r=>r.period===period&&inUnit(r)&&(ctx.canReview||r.actor===ctx.employee));
    const pending=my.filter(r=>r.status==='待确认');
    $('metrics').innerHTML=metric(ctx.canReview?'待确认资料':'我已收件',ctx.canReview?pending.length:my.length)+metric(ctx.canReview?'我已确认归档':'待会计确认',ctx.canReview?my.filter(r=>r.confirmed_by===ctx.employee&&r.status==='已归档').length:pending.length)+metric(ctx.canReview?'重复交接':'已归档',my.filter(r=>r.status===(ctx.canReview?'重复交接':'已归档')).length);
    $('homeBody').innerHTML='<section><div class="board-head"><h2>'+(ctx.canReview?'等待归属确认':'我的收件记录')+'</h2><button class="primary" id="goDocs">'+(ctx.canReview?'办理归属确认':'进入收件')+'</button></div>'+docRows(ctx.canReview?pending:my)+'</section>';
    $('goDocs').onclick=()=>{$('month').value=period;tab=ctx.canReview?'待确认':'全部';location.hash='docs'};
  }
  if(hand.length){
    const pending=hand.filter(x=>x.status==='待确认').length,missing=hand.filter(x=>x.status==='待补原件').length;
    $('homeBody').insertAdjacentHTML('afterbegin','<section class="manual-home"><div class="board-head"><h2>手动录入 · '+hand.length+' 条</h2><button id="showHand">查看手填资料</button></div>'+
      '<p>待确认 '+pending+'　待补原件 '+missing+'　已补原件 '+(hand.length-pending-missing)+'</p></section>');
    $('showHand').onclick=()=>{$('month').value=period;$('room').value=activeRoom;buttons();location.hash='docs'};
  }
}
function itemDialog(){
  $('details').innerHTML='<h2>添加本月应交项目</h2><p>'+safe($('focusMonth').value)+'</p><form id="itemForm" class="item-form"><label>单位<select name="unit" required>'+choices(Object.entries(ctx.units),selectedUnit())+'</select></label><label>应交资料名称<input name="label" maxlength="80" required placeholder="例如：基本户对账单"></label><label>资料类型<select name="kind">'+choices(['发票','合同','对账单','银行回单','入库单','验收单','其他资料'].map(t=>[t,t]))+'</select></label><label>收件跟进人<select name="owner" required>'+choices(Object.entries(ctx.owners))+'</select></label><label>收取频率<select name="frequency"><option value="once">仅本月</option><option value="monthly">每月固定收取</option></select></label><button class="primary">保存应交项目</button><p id="itemError" role="alert"></p></form>';
  $('detail').showModal();
  $('itemForm').onsubmit=async e=>{
    e.preventDefault();
    try{
      await post('/api/checklist',{...Object.fromEntries(new FormData(e.target)),recurring:e.target.elements.frequency.value==='monthly',period:$('focusMonth').value});
      $('detail').close();await home();
    }catch(err){$('itemError').textContent=why(err)}
  };
}
function filterRooms(){
  const unit=selectedUnit();
  for(const opt of $('room').options){
    const blocked=Boolean(unit && opt.value && !ctx.groups[opt.value].units.includes(unit));
    opt.hidden=opt.disabled=blocked;
  }
  if(activeRoom && unit && !ctx.groups[activeRoom].units.includes(unit)){
    $('unitFilter').value='';
    sessionStorage.removeItem('yf-scope');
    filterRooms();
  }
}
function scopeName(){
  const u=selectedUnit();
  $('brandName').textContent=ctx.units[u]||'一方财务';
  $('brandScope').textContent=u?'当前服务单位 · 切换':'全部服务单位 · 切换';
  const period=$('month').value;
  if(period)$('cycleMessage').textContent=period+'-25 开始本期收票。已收到的资料可随时登记，补交时请选择原所属月份。';
  const page=workspaceNav.title(location.hash.slice(1))||'工作概况';
  $('crumb').textContent=page;
  document.title=$('brandName').textContent+' · '+page;
}
async function navigate(){
  if(!ctx)return;
  const page=location.hash.slice(1)||'home';
  const sections={'invoice-orders':'orderSection',registrations:'registrationSection','special-services':'specialSection'};
  const invoices=page==='invoices'||Object.hasOwn(sections,page);
  const service=['monthly','billing','contracts','approvals','risks','flows','policy','seals','logs'].includes(page);
  const isHome=!invoices&&!service&&page!=='docs';
  workspaceNav.mount(isHome?'home':page);filterRooms();scopeName();buttons();
  $('overview').hidden=!isHome;$('intakePane').hidden=isHome||invoices||service;$('servicePane').hidden=!service;$('invoicePane').hidden=!invoices;
  if(service)return loadService();
  if(invoices){
    $('jobTitle').textContent=workspaceNav.title(page);
    $('invoiceNotice').textContent='';
    for(const [key,id] of Object.entries(sections)){
      $(id).hidden=page!=='invoices'&&key!==page;
      $(id).querySelector('h2').hidden=page!=='invoices';
    }
    return loadJobPage();
  }
  if(isHome)await home();else {await loadChecklist($('month').value);await reload();focusPendingDocument()}
}
function reportError(err){
  (!$('servicePane').hidden?$('serviceNotice'):!$('invoicePane').hidden?$('invoiceNotice'):$('overview').hidden?$('notice'):$('homeNotice')).textContent=why(err);
}
async function startWorkspace(){
  $('servicePeriod').value=$('focusMonth').value=$('month').value;
  $('unitFilter').innerHTML='<option value="">全部服务单位</option>'+choices(Object.entries(ctx.units));
  const remembered=Object.entries(ctx.units).find(([,val])=>val===sessionStorage.getItem('yf-scope'));
  if(remembered)$('unitFilter').value=remembered[0];
  $('unitFilter').onchange=()=>{
    sessionStorage.setItem('yf-scope',ctx.units[selectedUnit()]||'');
    if(!activeRoom)$('room').value='';
    navigate().catch(reportError);
  };
  homeShortcuts();
  $('homeRole').textContent=ctx.role+' · '+(ctx.canApprove?'经营与审批':ctx.canSupervise?'单位交接进度':ctx.canReview?'资料核对与月报编制':'日常收件');
  $('homeSummary').textContent=ctx.canApprove?'审批服务合同和费用调整，核对全公司收款与客户交付进度。':ctx.canSupervise?'核对每家单位的应交项目、缺件和实际办理人。':ctx.canReview?'核对来件归属，按单位编制月度财务成果报告，处理退回补齐事项。':'手动登记收到的消息或上传原件，跟进主办会计的确认结果。';
  $('focusMonth').onchange=()=>home().catch(reportError);
  $('month').onchange=async()=>{try{scopeName();await loadChecklist($('month').value);render()}catch(err){reportError(err)}};
  await navigate();
  async function sync(){
    if(document.hidden||busy||(ctx.manualEnabled&&ManualIntake.open())||$('detail').open||document.activeElement?.closest('.confirm'))return;
    try{if(!$('servicePane').hidden)await loadService();else if(!$('invoicePane').hidden)await loadJobPage();else if($('overview').hidden){
      const month=$('month').value,old=JSON.stringify(checklistByMonth.get(month));
      await loadChecklist(month);await reload(old===JSON.stringify(checklistByMonth.get(month)));
    }else await home()}catch(err){reportError(err)}
  }
  window.addEventListener('focus',sync);
  setInterval(sync,7000);
  window.addEventListener('hashchange',()=>navigate().catch(reportError));
}
init().catch(reportError);
