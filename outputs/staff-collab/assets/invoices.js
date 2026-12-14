'use strict';

let invoiceRows = [], invoiceLoad = 0;
const invoiceSteps = {
  '待核对': ['受理', '补件'], '待补资料': ['补回'], '办理中': ['登票', '补件'],
  '待交付': ['交付'], '已发送待签收': ['签收'], '已签收': []
};
const invoiceLabels = {
  '受理': ['核对并受理', '已核验的客户授权、合同及材料依据'],
  '补件': ['退回补件', '缺少的材料及跟进要求'],
  '补回': ['提交补回资料', '补回的文件名称及归档位置'],
  '登票': ['登记税务平台开票结果', '开票核对记录'],
  '交付': ['登记企微已发送', '实际收件人、发送时间及凭据'],
  '签收': ['登记客户签收', '客户确认人、确认时间及回复凭据']
};
function invoiceField(name,label,max=500){
  return '<label>'+safe(label)+'<input name="'+name+'" required maxlength="'+max+'"></label>';
}
async function loadInvoices(){
  const seq=++invoiceLoad;
  const rows=await api('/api/invoices');
  if(seq!==invoiceLoad || $('invoicePane').hidden || $('orderSection').hidden)return;
  invoiceRows=rows;
  const scoped=rows.filter(r=>!selectedUnit()||selectedUnit()===r.unit);
  $('invoiceList').innerHTML=scoped.map(r=>'<article class="card"><div class="file-head"><strong>'+
    safe(ctx.units[r.unit])+' · '+safe(r.buyer)+'</strong><span class="label">'+safe(r.status)+'</span></div><p>'+
    safe(ctx.groups[r.room].name)+' · 办理会计 '+safe(r.ownerName)+' · ¥'+(r.amount/100).toFixed(2)+'</p><button data-invoice-id="'+
    safe(r.id)+'">查看工单</button></article>').join('')||'<p class="empty">当前范围暂无开票委托。</p>';
  $('invoiceNew').hidden=!(ctx.canUpload||ctx.canReview);
  $('otherJobs').hidden=true;
  $('invoiceNotice').textContent='';
}
function invoiceDialog(title,html,submit){
  $('details').innerHTML='<h2>'+safe(title)+'</h2>'+html+'<p id="invoiceError" role="alert"></p>';
  if(!$('detail').open)$('detail').showModal();
  const form=$('details').querySelector('form');
  if(!form)return;
  form.onsubmit=async e=>{
    e.preventDefault();
    const button=form.querySelector('button[type=submit]');button.disabled=true;
    try {
      await submit(Object.fromEntries(new FormData(form)));
      $('detail').close();if($('overview').hidden)await loadInvoices();else await home();
    } catch(err){$('invoiceError').textContent=why(err)}
    finally{button.disabled=false}
  };
}
function newInvoice(){
  const id=crypto.randomUUID();
  const rooms=Object.entries(ctx.groups).filter(([,g])=>!selectedUnit()||g.units.includes(selectedUnit()));
  invoiceDialog('登记企微开票委托','<form class="item-form"><label>服务群<select name="room" required>'+
    choices(rooms.map(([k,g])=>[k,g.name]))+'</select></label><label>受托单位<select name="unit" required></select></label>'+
    invoiceField('source','委托人及企微沟通依据')+invoiceField('buyer','购买方抬头',180)+
    '<label>委托含税金额（元）<input name="amount" type="number" min="0.01" max="99999999999.99" step="0.01" required></label>'+
    invoiceField('description','开票内容和客户要求')+'<label>办理会计<select name="owner" required></select></label>'+
    '<button type="submit" class="primary">提交委托</button></form>', data=>post('/api/invoices',{...data,id}));
  const fields=$('details').querySelector('form').elements;
  function owners(){
    const options=Object.entries(ctx.reviewers).filter(([,p])=>p.groups[fields.room.value]?.includes(fields.unit.value));
    fields.owner.innerHTML=choices(options.map(([k,p])=>[k,p.name]));
  }
  function units(){
    const ids=ctx.groups[fields.room.value]?.units||[];
    fields.unit.innerHTML='<option value="">请选择实际委托单位</option>'+choices(ids.map(k=>[k,ctx.units[k]]),selectedUnit()||(ids.length===1?ids[0]:''));
    owners();
  }
  fields.room.onchange=units;fields.unit.onchange=owners;units();
}
function viewInvoice(id){
  const r=invoiceRows.find(x=>x.id===id);
  if(!r)return;
  const actions=invoiceSteps[r.status].filter(a=>{
    if(['受理','补件','登票'].includes(a))return ctx.canReview&&r.owner===ctx.employee;
    if(a==='补回')return ctx.canUpload;
    return ctx.canUpload||ctx.canReview;
  });
  const summary='<p>'+safe(ctx.units[r.unit])+' · '+safe(r.status)+' · 办理会计 '+safe(r.ownerName)+'</p><p>购买方 '+safe(r.buyer)+
    ' · ¥'+(r.amount/100).toFixed(2)+'</p><p>'+safe(r.description)+'</p>'+
    (r.number?'<p>已开票号 '+safe(r.number)+' · 原件 '+safe(r.original)+'</p>':'')+
    '<h3>办理记录</h3>'+r.events.map(e=>'<p>'+safe(stamp(e.at))+' · '+safe(e.name)+' · '+safe(e.action)+'<br>'+safe(e.note)+'</p>').join('');
  const form=actions.length?'<form class="item-form"><label>办理动作<select name="action">'+choices(actions.map(a=>[a,invoiceLabels[a][0]]))+
    '</select></label><div id="invoiceFields"></div><button type="submit" class="primary">保存办理记录</button></form>':'';
  invoiceDialog('受托开票工单',summary+form,data=>post('/api/invoice-step',{...data,id:r.id,version:r.version}));
  if(actions.length){
    const select=$('details').querySelector('[name=action]');
    const update=()=>$('invoiceFields').innerHTML=invoiceField('note',invoiceLabels[select.value][1])+
      (select.value==='登票'?invoiceField('number','税务平台已开具的票号',64)+invoiceField('original','正式票据归档位置',250):'');
    select.onchange=update;update();
  }
}
$('invoiceNew').onclick=newInvoice;
$('invoiceRefresh').onclick=()=>loadInvoices().catch(reportError);
$('invoiceList').onclick=e=>{const b=e.target.closest('[data-invoice-id]');if(b)viewInvoice(b.dataset.invoiceId)};
