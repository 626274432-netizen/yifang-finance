'use strict';
// Shared by the authenticated desk and the isolated browser walkthrough.
// Calls to save, list, and upload are supplied by the respective environment.
const ManualIntake = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const opt = (items, chosen) => items.map(([key, label]) =>
    '<option value="'+esc(key)+'"'+(key===chosen?' selected':'')+'>'+esc(label)+'</option>').join('');
  const at = time => new Date(time).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const modal = document.createElement('dialog');
  modal.id='manualDialog';
  modal.setAttribute('aria-labelledby','manualHeading');
  document.body.append(modal);

  function show(title, intro, fields='', caption='', submit) {
    modal.innerHTML='<div class="file-head"><h2 id="manualHeading">'+esc(title)+'</h2><button type="button" data-close>关闭</button></div>'+intro+
      (fields?'<form class="item-form" id="manualForm">'+fields+'<p role="alert"></p><button class="primary" type="submit">'+esc(caption)+'</button></form>':'');
    const form=modal.querySelector('form');
    modal.querySelector('[data-close]').onclick=()=>modal.close();
    if(form)form.onsubmit=async e=>{
      e.preventDefault();
      const send=form.querySelector('[type=submit]'), alert=form.querySelector('[role=alert]');
      if(send.disabled)return;
      send.disabled=true;alert.textContent='';
      try{
        const p=Object.fromEntries(new FormData(form));
        for(const k in p) p[k]=p[k].trim();
        await submit(p);
        modal.close();
      }catch(err){alert.textContent=err.message||'保存失败，请稍后重试。'}
      finally{send.disabled=false}
    };
    if(!modal.open)modal.showModal();
    modal.scrollTop=0;
    return form;
  }

  function create(env) {
    const {room,period,groups,units,unit}=env;
    const rooms=Object.entries(groups).filter(([id,g])=>g.units.length&&(!unit||g.units.includes(unit))&&(!env.locked||id===room));
    const requestId=crypto.randomUUID();
    const form=show('手动录入资料',
      '<p class="manual-tip">可直接粘贴已核对的消息内容。主办会计确认归属后，仍需补齐原件。</p>'+
      (env.demo?'<div class="file-head"><small>仅使用虚构资料</small><button type="button" data-example>填入虚构示例</button></div>':''),
      '<div class="manual-pair"><label>服务群<select name="room" required>'+
      opt([...(rooms.length===1?[]:[['','请选择服务群']]),...rooms.map(([id,g])=>[id,g.name])],room)+'</select></label>'+
      '<label>资料所属月份<input type="month" name="period" required value="'+esc(period)+'"></label></div>'+
      '<label>建议归属单位（可暂不确定）<select name="hint"></select></label>'+
      '<div class="manual-pair"><label>资料名称<input name="name" list="manualNames" maxlength="80" placeholder="如销售发票、银行回单" required></label>'+
      '<datalist id="manualNames">'+opt(['销售发票','基本户对账单','采购合同','服务合同','银行回单','工资表','入库单','费用报销单'].map(x=>[x,x]))+'</datalist>'+
      '<label>金额（元，选填）<input name="amount" type="text" inputmode="decimal" maxlength="16" placeholder="未核实可留空"></label></div>'+
      '<label>资料来源<input name="source" list="manualSources" value="企微群消息" maxlength="40" required></label>'+
      '<datalist id="manualSources">'+opt(['企微群消息','企微私聊','电话沟通','纸质交接','邮件','其他'].map(x=>[x,x]))+'</datalist>'+
      '<label>资料内容或消息摘要<textarea name="summary" rows="3" maxlength="1000" required placeholder="记录交件人、时间和业务内容"></textarea></label>'+
      '<label>凭据位置或跟进说明<input name="reference" maxlength="300" required placeholder="如群内消息时间、纸质档案号或约定补件日期"></label>',
      '保存并交主办确认',p=>{
        if(!p.name||!p.source||!p.summary||!p.reference)throw Error('请补齐资料名称、来源、内容和跟进说明。');
        if(p.amount&&!/^\d{1,11}(?:\.\d{1,2})?$/.test(p.amount))throw Error('金额请填写非负数字，最多两位小数，未核实时可留空。');
        if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(p.period))throw Error('请核对资料所属月份。');
        return env.save({...p,requestId,action:'create'});
      });
    const f=form.elements;
    const refresh=()=>{
      const ids=groups[f.room.value]?.units||[];
      f.hint.innerHTML=opt([['','暂不确定，交主办核对'],...ids.map(id=>[id,units[id]])],ids.length===1?ids[0]:unit);
    };
    f.room.onchange=refresh;refresh();
    const example=modal.querySelector('[data-example]');
    if(example)example.onclick=()=>{
      if(!f.room.value&&rooms.length){f.room.value=rooms[0][0];refresh()}
      const b=f.hint.value==='b';
      const title=b?'服务合同':(env.testSamples?'采购合同':'销售发票');
      f.namedItem('name').value=title;
      f.amount.value='1280.00';
      f.source.value='企微群消息';
      f.summary.value='【虚构演练】客户告知本月'+title+'已整理，金额 1,280 元，稍后发送原件。';
      f.reference.value='测试群 10:20 的消息，约定明日补交。';
    };
  }

  function describe(r, env) {
    return '<div class="manual-description"><strong>'+esc(r.name)+'</strong> · '+esc(r.status)+
      '<p>'+esc([env.groups[r.room]?.name,r.period,r.source,r.company||(r.hint?'建议 '+env.units[r.hint]:'归属待核对')].join(' · '))+'</p>'+
      '<p>'+esc(r.summary)+'</p><p>跟进说明　'+esc(r.reference)+'</p>'+
      (r.amount?'<p>登记金额　'+esc(r.amount)+' 元</p>':'')+
      (r.unit?'<p>对应项目　'+esc(r.itemLabel||'补充资料')+'</p>':'')+
      (r.docName?'<p>已关联　'+esc(r.docName)+'</p>':'')+
      (r.reason?'<p>作废原因　'+esc(r.reason)+'</p>':'')+'</div>';
  }
  function review(r,env){
    const ids=env.groups[r.room].units;
    const form=show('确认手填资料归属',describe(r,env),
      '<label>确认归属单位<select name="unit" required>'+opt([['','请核对并选择单位'],...ids.map(id=>[id,env.units[id]])],ids.length===1?ids[0]:'')+'</select></label>'+
      '<label>应交项目<select name="item" required></select></label>'+
      '<small>确认后标记为待补原件，暂不冲减缺件。</small>',
      '确认归属，待补原件',p=>env.save({action:'confirm',id:r.id,unit:p.unit,item:p.item==='extra'?null:Number(p.item)}));
    const refresh=()=>{
      const items=env.items.filter(i=>i.unit===form.elements.unit.value&&i.period===r.period);
      form.elements.namedItem('item').innerHTML=opt([['','请选择应交项目'],...items.map(i=>[i.id,i.label]),['extra','补充资料（不抵扣缺件）']]);
    };
    form.elements.unit.onchange=refresh;refresh();
  }
  function candidates(r,env){
    return env.docs.filter(d=>d.status==='已归档'&&d.room===r.room&&d.unit===r.unit&&d.period===r.period&&
      (!r.item||!d.itemLabel||r.itemLabel===d.itemLabel)&&!env.list.some(m=>m.doc===d.id));
  }
  function handle(op,r,env){
    if(op==='review')return review(r,env);
    if(op==='upload')return env.upload(r);
    if(op==='link'){
      const docs=candidates(r,env);
      if(!docs.length)return show('关联已归档原件',describe(r,env)+
        '<p class="manual-tip">当前没有相符的原件。请由辅助会计补交，再由主办会计在原件台账确认归属。原件须属于同一服务群、单位和月份，且未用于其他手填记录。</p>');
      return show('关联已归档原件',describe(r,env),
        '<label>选择已核对的原件<select name="doc" required>'+opt([['','请选择原件'],...docs.map(d=>[d.id,d.name+' · '+(d.itemLabel||'未对应清单')+' · '+at(d.received)])])+'</select></label>'+
        '<small>请核对文件内容，确认后将保留关联记录。</small>','确认关联原件',
        p=>env.save({action:'link',id:r.id,doc:p.doc}));
    }
    if(op==='void')return show('作废手填记录',describe(r,env),
      '<label>作废原因<textarea name="reason" required maxlength="300" rows="2"></textarea></label><small>记录留存备查，不会删除原件或更改应交清单。</small>',
      '确认作废',p=>{if(!p.reason)throw Error('请填写作废原因。');return env.save({action:'void',id:r.id,reason:p.reason})});
    show('手填资料与办理记录',describe(r,env)+'<h3>办理记录（北京时间）</h3><ol>'+
      r.events.map(e=>'<li>'+esc(at(e.at)+' · '+e.actorName+' · '+e.action)+'</li>').join('')+'</ol>');
  }
  function ledger(node,env){
    const list=env.list.filter(r=>r.period===env.period&&(!env.room||r.room===env.room)&&
      (!env.unit||(r.unit?r.unit===env.unit:env.groups[r.room].units.includes(env.unit))));
    const pending=list.filter(r=>r.status==='待确认').length, missing=list.filter(r=>r.status==='待补原件').length;
    node.innerHTML='<div class="file-head"><h2>手动录入记录 · '+list.length+'</h2><small>待确认 '+pending+'　待补原件 '+missing+'</small></div>'+
      (list.length?list.map((r,i)=>{
        const review=env.canReview&&r.actor!==env.employee, waiting=r.status==='待补原件', active=waiting||r.status==='待确认';
        const ready=waiting&&candidates(r,env).some(d=>r.item&&r.itemLabel===d.itemLabel);
        const btn=(op,title,main=false)=>'<button type="button" data-manual="'+op+'" '+(main?'class="primary"':'')+'>'+title+'</button>';
        return '<article class="card" data-manual-index="'+i+'"><div class="file-head"><strong>'+esc(r.name)+'</strong><span class="label '+(active?'pending':'')+'">'+esc(r.status)+'</span></div>'+
          '<p>'+esc([r.company||(r.hint?'建议 '+env.units[r.hint]:'单位待核对'),r.itemLabel,r.amount?r.amount+' 元':'',r.source].filter(Boolean).join(' · '))+'</p>'+
          '<small>'+esc([env.groups[r.room]?.name,r.period,r.senderName+' 录入',at(r.received),r.reviewName?r.reviewName+' 确认':'',r.docName].filter(Boolean).join(' · '))+'</small>'+
          (waiting?'<p class="check-missing">'+esc(r.reference)+'</p>':'')+
          '<div class="actions">'+(review&&r.status==='待确认'?btn('review','确认归属',true):'')+
          (env.canUpload&&waiting?(ready?'<small>该项目已有归档原件，请主办会计核对关联。</small>':'')+btn('upload',ready?'另补原件':'补交原件',!ready):'')+
          (review&&waiting?btn('link','关联已归档原件',true):'')+btn('detail','查看手填记录')+
          (active&&(r.actor===env.employee||env.canSupervise)?btn('void','作废'):'')+'</div></article>';
      }).join(''):'<p class="muted">当前范围暂无手填资料。'+(env.canUpload?'只有消息或纸质线索时，可先手动录入。':'辅助会计录入后可在此查看。')+'</p>');
    node.onclick=e=>{
      const b=e.target.closest('[data-manual]');if(!b)return;
      const r=list[Number(b.closest('[data-manual-index]').dataset.manualIndex)];
      handle(b.dataset.manual,r,env);
    };
    return list;
  }
  return {create,ledger,show,open:()=>modal.open,close:()=>modal.close()};
})();
