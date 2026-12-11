'use strict';
const $ = id => document.getElementById(id);
const safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const drafts=new Map();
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
  const ready=ctx && $('room').value && $('month').value && !busy;
  $('room').disabled=busy||!!activeRoom; $('month').disabled=busy;
  for(const id of ['samples','local']) $(id).disabled=!ready;
  $('wecom').disabled=!ready||!sdk||unboundChat;
}
async function reload() {
  const ticket=++loading;
  const records=await api('/api/documents');
  if(ticket===loading){rows=records;render()}
}
function render(){
  const scoped=$('room').value?rows.filter(r=>r.room===$('room').value):rows;
  $('tabs').innerHTML=['全部','待确认','已归档','重复交接'].map(t=>'<button data-tab="'+t+'" aria-pressed="'+(t===tab)+'">'+t+' '+(t==='全部'?scoped:scoped.filter(r=>r.status===t)).length+'</button>').join('');
  const visible=scoped.filter(r=>tab==='全部'||r.status===tab);
  $('records').innerHTML=visible.map(r=>{
    const g=ctx.groups[r.room], pending=r.status==='待确认';
    const hints=r.hints.map(x=>ctx.units[x]).filter(Boolean).join('、')||'无明确建议';
    const draft=drafts.get(r.id)||{unit:'',period:r.period};
    const controls=pending&&!ctx.canReview?'<p>待会计核对归属。</p>':pending?'<p>建议归属：'+safe(hints)+'</p><small>'+safe(r.reason)+'</small><div class="confirm"><label>确认单位<select data-unit><option value="">请选择单位</option>'+choices(g.units.map(x=>[x,ctx.units[x]]),draft.unit)+'</select></label><label>所属月份<input type="month" data-period value="'+safe(draft.period)+'"></label><button data-confirm class="primary">确认并归档</button></div>':'<p>'+safe(r.company)+' · '+safe(r.period)+' · '+safe(r.kind)+'</p>';
    return '<article class="card" data-id="'+safe(r.id)+'"><div class="file-head"><strong>'+safe(r.name)+'</strong><span class="label '+(pending?'pending':'')+'">'+safe(r.status)+'</span></div><small>'+safe(g.name)+' · '+safe(r.source)+'</small>'+controls+'<button data-detail>原件与办理记录</button></article>';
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
$('samples').onclick=action(async()=>{
  const names=ctx.groups[$('room').value].units.map(u=>ctx.units[u]);
  const items=names.map((n,i)=>new File(['仅供隔离演练，无实际交易。\n合同委托单位：'+n], '演练合同-'+(i+1)+'.txt'));
  items.push(new File(['演练附件，收货清单。待会计核对归属。'],'演练待认领.txt'));
  await importBatch(localItems(items,'虚构样例'),scope());
});
$('wecom').onclick=action(async()=>{
  $('details').innerHTML='<h2>从企微选择资料</h2><p>选择本批资料类型。不同类型可分批选入同一台账。</p><div class="actions"><button data-pick="file">文件（PDF、表格等）</button><button data-pick="image">图片</button></div>';
  $('detail').showModal();
});
$('details').onclick=action(async e=>{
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
$('room').onchange=()=>{buttons();render()};$('month').oninput=buttons;
$('refresh').onclick=action(reload);
$('failures').onclick=action(async e=>{
  if(busy||!e.target.hasAttribute('data-retry'))return;
  const f=failures.splice(Number(e.target.dataset.retry),1)[0];await importBatch([f.file],f.scope,true);
});
$('records').onchange=e=>{
  const block=e.target.closest('[data-id]');
  if(block&&block.querySelector('[data-unit]'))drafts.set(block.dataset.id,{unit:block.querySelector('[data-unit]').value,period:block.querySelector('[data-period]').value});
};
$('records').onclick=action(async e=>{
  const block=e.target.closest('[data-id]');if(!block)return;const id=block.dataset.id;
  if(e.target.hasAttribute('data-confirm')){
    const unit=block.querySelector('[data-unit]').value, period=block.querySelector('[data-period]').value;
    if(!unit||!period){status('请逐份选择归属单位和月份。');return}
    e.target.disabled=true;
    try{const r=await post('/api/confirm',{id,unit,period});drafts.delete(id);await reload();status(r.name+' · '+r.company+' · '+r.status)}
    finally{e.target.disabled=false}
  }else if(e.target.hasAttribute('data-detail')){
    const r=await api('/api/documents/'+id);
    const time=value=>new Date(value).toLocaleString('zh-CN');
    $('details').innerHTML='<h2>原件与办理记录</h2><h3>'+safe(r.name)+'</h3><p>'+safe(r.company||'待确认归属')+' · '+safe(r.period)+' · '+safe(r.status)+'</p><p>'+safe(r.reason)+'</p><p>所选服务群用于归档；会话选件接口不提供原群和发送人。</p><p>收件员工 '+safe(r.actor===ctx.employee?ctx.name:r.actor)+' · '+safe(time(r.received))+'</p>'+(r.message_time?'<p>企微选件返回的文件发送时间 '+safe(time(r.message_time*1000))+'</p>':'')+'<p><a href="/api/documents/'+id+'/original" download>下载所选原件</a></p><small>SHA-256</small><pre>'+safe(r.hash)+'</pre>'+(r.origin?'<p>对应原归档编号 '+safe(r.origin)+'</p>':'')+'<h3>识别摘要</h3><pre>'+safe(r.excerpt||'未提取到可读正文，请核对原件。')+'</pre><h3>操作记录</h3><ul>'+r.events.map(x=>'<li>'+safe(time(x.at))+' · '+safe(x.actor)+' · '+safe(x.action)+'</li>').join('')+'</ul>';
    $('detail').showModal();
  }
});
async function init(){
  ctx=await api('/api/context');$('employee').textContent=(ctx.demo?'隔离试用 · ':'')+ctx.name;
  $('home').hidden=$('samples').hidden=!ctx.demo;
  $('room').innerHTML='<option value="">请选择服务群</option>'+choices(Object.entries(ctx.groups).map(([id,g])=>[id,g.name]));
  const d=new Date();$('month').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
  let tip=ctx.demo?'隔离环境使用虚构单位，可导入本群演练样例或上传演练文件。':'手机企微支持从会话选件；电脑端可从本机批量上传。';
  try{
    if (ctx.demo || /wxwork/i.test(navigator.userAgent) && /Android|iPhone|iPad/i.test(navigator.userAgent)) sdk=await registerPicker(ctx,post);
    if(sdk){
      const context=await sdk.getContext();
      if(context.entry==='group_chat_tools'){
        unboundChat=true;const {chatId}=await sdk.getCurExternalChat();
        if(Object.hasOwn(ctx.groups,chatId)){unboundChat=false;activeRoom=chatId;$('room').value=chatId}
        else{unboundChat=true;tip+=' 当前会话未绑定已授权服务群，无法从此入口选件。'}
      }
    }
  }catch(e){tip+=' 企微入口提示：'+why(e)}
  $('hint').textContent=tip;buttons();await reload();
}
init().catch(e=>status(why(e)));
