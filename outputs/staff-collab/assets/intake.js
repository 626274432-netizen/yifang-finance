'use strict';
const $ = id => document.getElementById(id);
const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const drafts=new Map();
let manualRows=[],focusManual='';
async function enableManual(){
  const css=document.createElement('link');
  css.rel='stylesheet';css.href='/assets/manual.css';document.head.append(css);
  await new Promise((ok,fail)=>{
    const script=document.createElement('script');
    script.src='/assets/manual.js';script.onload=ok;script.onerror=()=>fail(Error('手动录入界面未加载，请刷新。'));
    document.head.append(script);
  });
  $('manualLedger').hidden=false;
  $('manualNew').hidden=!ctx.canUpload;
  $('manualNew').onclick=()=>ManualIntake.create(manualEnv());
}
function manualEnv(){
  return {...ctx,...scope(),unit:selectedUnit(),locked:!!activeRoom,list:manualRows,docs:rows,
    items:checklistByMonth.get($('month').value)||[],save:saveManual,
    upload:r=>{
      $('room').value=r.room;buttons();tab='全部';render();
      status('补交「'+r.name+'」后，由主办会计核对原件并关联手填记录。');
      $('collect').scrollIntoView({block:'start'});
      if(ctx.testSamples)$('wecom').click();else $('local').click();
    }};
}
async function saveManual(data){
  const saved=await post('/api/manual-intake',data);
  $('month').value=$('focusMonth').value=saved.period;$('room').value=saved.room;
  scopeName();buttons();
  const messages={create:'已保存，待主办会计确认归属。',confirm:'归属已确认，仍需补交原件。',link:'已关联归档原件。',void:'已作废，办理记录仍保留。'};
  status(saved.name+' · '+messages[data.action]);
  try{await loadChecklist(saved.period);await reload()}
  catch(e){status('记录已保存，台账刷新失败，请点击刷新。')}
}
function showManual(){
  if(!ctx.manualEnabled)return;
  const list=ManualIntake.ledger($('manualLedger'),manualEnv());
  if(focusManual){
    const card=$('manualLedger').querySelector('[data-manual-index="'+list.findIndex(x=>x.id===focusManual)+'"]');
    focusManual='';
    if(card){card.tabIndex=-1;card.scrollIntoView({block:'center'});card.focus({preventScroll:true})}
    else status('记录已更新，请刷新核对。');
  }
}
const choices = (pairs,selected='') => pairs.map(([k,v]) => '<option value="'+safe(k)+'"'+(k===selected?' selected':'')+'>'+safe(v)+'</option>').join('');
let ctx, sdk, activeRoom='', unboundChat=false, rows=[], tab='全部', busy=false, failures=[], loading=0;
async function api(url, opts) {
  const res=await fetch(url,opts);
  if (!res.ok) {const data=await res.json().catch(()=>({}));throw new Error(data.error||'连接失败，请重试。')}
  return res.json();
}
const post=(url,data)=>api(url,{method:'POST',headers:{'Content-Type':'application/json','X-Intake':'1'},body:JSON.stringify(data)});
function status(text) {$('notice').textContent=text}
function why(error) {return error?.message||error?.errMsg||'请求未完成，请重新打开原文件。'}
function buttons() {
  const ready=ctx?.canUpload && $('room').value && $('month').value && !busy;
  $('room').disabled=busy||!!activeRoom; $('month').disabled=busy;
  $('manualNew').disabled=busy; $('local').disabled=!ready;
  $('wecom').disabled=!ready||(!sdk&&!ctx?.demo)||unboundChat;
}
async function reload(onlyChanges=false) {
  const ticket=++loading;
  const [records,notes]=await Promise.all([api('/api/documents'),ctx.manualEnabled?api('/api/manual-intake'):[]]);
  if(ticket===loading && (onlyChanges!==true || JSON.stringify([rows,manualRows])!==JSON.stringify([records,notes]))){
    rows=records;manualRows=notes;render();
  }
}
function render(){
  showManual();
  const scoped=rows.filter(r=>(!$('room').value||r.room===$('room').value) && r.period===$('month').value && inUnit(r));
  $('tabs').innerHTML=['全部','待确认','已归档','重复交接'].map(t=>'<button data-tab="'+t+'" aria-pressed="'+(t===tab)+'">'+t+' '+(t==='全部'?scoped:scoped.filter(r=>r.status===t)).length+'</button>').join('');
  const visible=scoped.filter(r=>tab==='全部'||r.status===tab);
  $('records').innerHTML=visible.map(r=>{
    const g=ctx.groups[r.room], pending=r.status==='待确认';
    const hints=r.hints.map(x=>ctx.units[x]).filter(Boolean).join('、')||'无明确建议';
    const draft=drafts.get(r.id)||{unit:'',period:r.period};
    const controls=pending&&!ctx.canReview?'<p>待会计核对归属。</p>':pending?'<p>建议归属：'+safe(hints)+'</p><small>'+safe(r.reason)+'</small><div class="confirm"><label>确认单位<select data-unit><option value="">请选择单位</option>'+choices(g.units.map(x=>[x,ctx.units[x]]),draft.unit)+'</select></label><label>所属月份<input type="month" data-period value="'+safe(draft.period)+'"></label><label>应交项目<select data-item>'+itemOptions(draft)+'</select></label>'+disagreement(r,draft)+'<button data-confirm class="primary">确认并归档</button></div>':'<p>'+safe(r.company)+' · '+safe(r.period)+' · '+safe(r.kind)+'</p>';
    return '<article class="card" data-id="'+safe(r.id)+'"><div class="file-head"><strong>'+safe(r.name)+'</strong><span class="label '+(pending?'pending':'')+'">'+safe(r.status)+'</span></div><small>'+safe(g.name)+' · '+safe(r.source)+' · 收件 '+safe(r.senderName)+' · '+safe(stamp(r.received))+'</small>'+controls+(r.status==='已归档'?(r.itemLabel?'<p>应交项目 · '+safe(r.itemLabel)+'</p>':ctx.canReview?'<button data-match>核对应交项目</button> ':'<p>尚未对应月度应交项目</p>'):'')+(r.status==='已归档'&&(ctx.canReview||ctx.canSupervise)?'<button data-change>更正归属与记录</button> ':'')+'<button data-detail>原件与办理记录</button></article>';
  }).join('')||'<p class="empty">当前范围没有'+(tab==='全部'?'收件':tab+'资料')+'。</p>';
}
function errors(){
  $('failures').innerHTML=failures.map((f,i)=>'<p class="err">'+safe(f.file.name)+' · '+safe(f.reason)+' <button data-retry="'+i+'">重试此份</button></p>').join('');
}
async function importBatch(items, scope, retry=false){
  if(busy||!items.length)return;
  busy=true;buttons();if(!retry) failures=[];errors();
  let accepted=0,pending=0,duplicate=0,archived=0;
  try{
    for(const [i,file] of items.entries()){
      status('正在处理 '+(i+1)+' / '+items.length+' · '+file.name);
      try{
        if(!file.size||file.size>MAX_FILE) throw new Error('仅接收非空且不超过 20 MiB 的单份原件。');
        const meta={name:file.name,room:scope.room,period:scope.period,requestId:file.requestId??=crypto.randomUUID(),source:file.source,messageTime:file.messageTime??null};
        const body=await file.read();
        if(body.size!==file.size)throw new Error('原件大小不一致，请重选。');
        const saved=await api('/api/import',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Intake':'1','X-File-Meta':encodeURIComponent(JSON.stringify(meta))},body});
        accepted++;
        if(saved.status==='待确认')pending++;else if(saved.status==='已归档')archived++;else duplicate++;
      }catch(e){failures.push({file,scope,reason:why(e)})}
    }
    await reload();errors();
    status('已接收 '+accepted+' 份，待确认 '+pending+' 份，已归档 '+archived+' 份，重复 '+duplicate+' 份。'+(failures.length?' '+failures.length+' 份未完成，可单独重试。':''));
  }finally{busy=false;buttons()}
}
function scope(){return {room:$('room').value,period:$('month').value}}
function localItems(files,source){return Array.from(files,f=>({name:f.name,size:f.size,source,read:async()=>f}))}
function action(fn){return async e=>{try{await fn(e)}catch(error){status(why(error))}}}
$('files').onchange=action(async e=>{const files=Array.from(e.target.files);e.target.value='';await importBatch(localItems(files,'本机上传'),scope())});
$('local').onclick=()=>$('files').click();
$('wecom').onclick=action(async()=>{
  if(!sdk && ctx.demo){await showDemoPicker();return}
  $('details').innerHTML='<h2>从企微选择资料</h2><p>选择本批资料类型。不同类型可分批选入同一台账。</p><div class="actions"><button data-pick="file">文件（PDF、表格等）</button><button data-pick="image">图片</button></div>';
  $('detail').showModal();
});
$('details').onclick=action(async e=>{
  if(e.target.closest('[data-demo-import]')){
    const selected=Array.from($('details').querySelectorAll('[data-sample]:checked'),n=>demoFiles[Number(n.value)]);
    if(!selected.length)return;
    $('detail').close();await importBatch(localItems(selected,'虚构样例'),scope());return;
  }
  const type=e.target.closest('[data-pick]')?.dataset.pick;if(!type)return;
  $('detail').close();const prior=scope();let selected;
  busy=true;buttons();
  try{selected=await conversationFiles(sdk,type)}
  catch(err){if(/cancel|取消/i.test(why(err))){status('已取消选件。');return}throw err}
  finally{busy=false;buttons()}
  await importBatch(selected,prior);
});
$('close').onclick=()=>$('detail').close();
$('tabs').onclick=e=>{if(e.target.dataset.tab){tab=e.target.dataset.tab;render()}};
$('room').onchange=()=>{buttons();render()};$('month').oninput=()=>{buttons();render()};
$('refresh').onclick=action(async()=>{await loadChecklist($('month').value);await reload()});
$('failures').onclick=action(async e=>{
  if(busy||!e.target.hasAttribute('data-retry'))return;
  const f=failures.splice(Number(e.target.dataset.retry),1)[0];await importBatch([f.file],f.scope,true);
});
$('records').onchange=action(async e=>{
  const block=e.target.closest('[data-id]');
  if(!block?.querySelector('[data-unit]'))return;
  const draft={unit:block.querySelector('[data-unit]').value,period:block.querySelector('[data-period]').value,item:block.querySelector('[data-item]').value,overrideReason:block.querySelector('[data-override]').value};
  const row=rows.find(x=>x.id===block.dataset.id);
  block.querySelector('.ownership-warning').hidden=!mismatch(row,draft.unit);
  if(e.target.hasAttribute('data-override')){drafts.set(row.id,draft);return}
  if(!e.target.hasAttribute('data-item')){
    draft.item='';drafts.set(block.dataset.id,draft);
    await loadChecklist(draft.period);
    if(drafts.get(block.dataset.id)===draft && block.isConnected)block.querySelector('[data-item]').innerHTML=itemOptions(draft);
  }else drafts.set(block.dataset.id,draft);
});
$('records').onclick=action(async e=>{
  const block=e.target.closest('[data-id]');if(!block)return;const id=block.dataset.id;
  if(e.target.hasAttribute('data-confirm')){
    const unit=block.querySelector('[data-unit]').value, period=block.querySelector('[data-period]').value;
    if(!unit||!period){status('请逐份选择归属单位和月份。');return}
    const choice=block.querySelector('[data-item]').value;
    if(!choice){status('请选应交项目，或明确选为补充资料。');return}
    const item=choice==='extra'?null:Number(choice);
    const overrideReason=block.querySelector('[data-override]').value.trim();
    if(mismatch(rows.find(x=>x.id===id),unit)&&!overrideReason){status('归属与建议不同，请填写核对依据。');block.querySelector('[data-override]').focus();return}
    e.target.disabled=true;
    try{const r=await post('/api/confirm',{id,unit,period,item,overrideReason});drafts.delete(id);await reload();status(r.name+' · '+r.company+' · '+r.status)}
    finally{e.target.disabled=false}
  }else if(e.target.hasAttribute('data-change')){await changeForm('资料',rows.find(x=>x.id===id))
  }else if(e.target.hasAttribute('data-match')){
    const r=rows.find(x=>x.id===id);
    await loadChecklist(r.period);
    const list=(checklistByMonth.get(r.period)||[]).filter(x=>x.unit===r.unit);
    $('details').innerHTML='<h2>核对应交项目</h2><p>'+safe(r.company)+' · '+safe(r.period)+'</p><p>'+safe(r.name)+'</p>'+(list.length?'<form id="matchForm" class="item-form"><label>应交项目<select required name="item"><option value="">请选择项目</option>'+choices(list.map(x=>[x.id,x.label]))+'</select></label><button class="primary">确认对应项目</button><p role="alert" id="matchError"></p></form>':'<p>该单位本月尚未建立应交项目，请主管先维护清单。</p>');
    $('detail').showModal();
    if(list.length)$('matchForm').onsubmit=async ev=>{
      ev.preventDefault();try{
        await post('/api/match-item',{id,item:Number(new FormData(ev.target).get('item'))});
        $('detail').close();await reload();status('已更新应交项目。')
      }catch(err){$('matchError').textContent=why(err)}
    };
  }else if(e.target.hasAttribute('data-detail')){
    const r=await api('/api/documents/'+id);
    const time=value=>new Date(value).toLocaleString('zh-CN');
    $('details').innerHTML='<h2>原件与办理记录</h2><h3>'+safe(r.name)+'</h3><p>'+safe(r.company||'待确认归属')+' · '+safe(r.period)+' · '+safe(r.status)+'</p><p>'+safe(r.reason)+'</p><p>所选服务群用于归档；会话选件接口不提供原群和发送人。</p><p>收件员工 '+safe(r.senderName)+' · '+safe(time(r.received))+'</p>'+(r.message_time?'<p>企微选件返回的文件发送时间 '+safe(time(r.message_time*1000))+'</p>':'')+'<p><a href="/api/documents/'+id+'/original" download>下载所选原件</a></p><small>SHA-256</small><pre>'+safe(r.hash)+'</pre>'+(r.origin?'<p>对应原归档编号 '+safe(r.origin)+'</p>':'')+'<h3>识别摘要</h3><pre>'+safe(r.excerpt||'未提取到可读正文，请核对原件。')+'</pre><h3>操作记录</h3><ul>'+r.events.map(x=>'<li>'+safe(time(x.at))+' · '+safe(x.actorName)+' · '+safe(x.action)+'</li>').join('')+'</ul>';
    $('detail').showModal();
  }
});
async function init(){
  ctx=await api('/api/context');$('employee').textContent=ctx.name+' · '+ctx.role;
  if(ctx.manualEnabled)await enableManual();
  $('wecom').parentElement.hidden=!ctx.canUpload;
  $('collect').querySelector('h2').textContent=ctx.canUpload?'接收资料':'筛选资料';
  $('wecom').textContent=ctx.demo?'演练企微批量选件':'从企微会话批量选件';
  $('deskIntro').textContent=ctx.canUpload?'可先登记消息或纸质资料，也可直接上传文件。由主办会计核对归属。':ctx.canReview?'核对原件、单位和应交项目。只收到部分材料时，先选“补充资料”，收齐后再对应清单。':'按服务群和月份查看原件及办理记录。';
  $('oldLedger').hidden=!ctx.demo||!!ctx.customerTrial;
  $('docChanges').hidden=!(ctx.canReview||ctx.canSupervise);
  if(!ctx.demo)document.querySelector('.sandbox').hidden=true;
  if(ctx.testSamples){
    $('local').hidden=true;
    document.querySelector('.sandbox').textContent='本机测试群';
  }
  $('room').innerHTML='<option value="">请选择服务群</option>'+choices(Object.entries(ctx.groups).map(([id,g])=>[id,g.name]));
  const d=new Date();$('month').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
  if(ctx.testSamples){activeRoom='qa-shared';$('room').value=activeRoom}
  let tip=ctx.testSamples?'仅用虚构资料。原件演练可选商贸采购合同、咨询服务合同，手动录入无需上传。':ctx.demo?'使用虚构文件演练企微选件，也可批量上传本机测试文件。':'手机企微支持从会话选件；电脑端可从本机批量上传。';
  try{
    if (!ctx.testSamples && ctx.canUpload && (ctx.demo || /wxwork/i.test(navigator.userAgent) && /Android|iPhone|iPad/i.test(navigator.userAgent))) sdk=await registerPicker(ctx,post);
    if(sdk){
      const context=await sdk.getContext();
      if(context.entry==='group_chat_tools'){
        unboundChat=true;const {chatId}=await sdk.getCurExternalChat();
        if(Object.hasOwn(ctx.groups,chatId)){unboundChat=false;activeRoom=chatId;$('room').value=chatId}
        else{unboundChat=true;tip+=' 当前会话未绑定已授权服务群，无法从此入口选件。'}
      }
    }
  }catch(e){tip+=' 企微入口提示：'+why(e)}
  $('hint').textContent=ctx.canUpload?tip:'同一服务群的待确认资料按群展示，归档后可按单位查看。';buttons();
  await startWorkspace();
  if(location.hash==='#docs'&&sessionStorage.getItem('yf-enter-manual')){
    sessionStorage.removeItem('yf-enter-manual');
    if(ctx.manualEnabled&&ctx.canUpload)$('manualNew').click();
    else status('请由辅助会计在新版共享台账手动录入资料。');
  }
}

