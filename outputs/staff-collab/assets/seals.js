'use strict';

function sealTime(){
  return new Date(Date.now()+8*3600000).toISOString().slice(0,16);
}

function sealHeading(s){
  return '<p>'+safe(ctx.units[s.unit]+' · '+s.name+' · '+s.code)+'</p>';
}

function sealForm(action,seal,people={}){
  let inputs='', proofLabel='交接单号或凭据位置', timeLabel='实际办理时间（北京时间）';
  if(action==='首次接收'){
    inputs=serviceSelect('unit','印鉴所属单位',[['','请选择单位'],...Object.entries(ctx.units)],selectedUnit())+
      serviceField('name','印鉴名称（如财务专用章）')+serviceField('code','本单位印鉴编号');
  }
  if(action==='首次接收'||action==='再次接收'){
    inputs+=serviceField('contact','交章人姓名');
    timeLabel='实际接收时间（北京时间）';
  }else if(action==='发起移交'){
    inputs=serviceSelect('recipient','指定接收人',[['','请选择同事'],...Object.entries(people).filter(([id])=>id!==ctx.employee)])+
      serviceField('purpose','移交事由');
  }else if(action==='登记用印'){
    inputs=serviceField('document','用印文件名称或编号')+serviceField('purpose','用印事由')+
      '<label>用印份数<input name="copies" type="number" min="1" max="999999" step="1" value="1" required></label>'+
      serviceSelect('usedBy','实际用印人',Object.entries(people),ctx.employee);
    timeLabel='实际用印时间（北京时间）';proofLabel='用印授权或归档凭据';
  }else if(action==='归还客户'){
    inputs=serviceField('contact','客户领回人姓名');
    timeLabel='实际交还时间（北京时间）';proofLabel='领回签收单号或凭据位置';
  }else if(action==='撤回移交'){
    proofLabel='撤回原因及依据';
  }
  const heading=seal?sealHeading(seal):'<p>由实际接收印鉴的员工登记。</p>';
  serviceDialog(action==='首次接收'?'接收并登记印鉴':action,heading,
    inputs+serviceField('actual',timeLabel,'datetime-local',sealTime())+serviceField('proof',proofLabel),
    action==='首次接收'?'保存接收记录':'保存'+action+'记录',
    p=>post('/api/seals',{...p,action,id:seal?.id,version:seal?.version}));
}

function sealReceive(s,people){
  const header=sealHeading(s)+'<p>'+safe('移交人 '+people[s.holder]+' → 接收人 '+people[s.pending])+'</p>';
  serviceDialog('办理印鉴交接',header,
    serviceSelect('action','核对实物后选择',[['','请选择办理结果'],...selectOptions(['确认接收','退回移交'])])+
    serviceField('actual','实际办理时间（北京时间）','datetime-local',sealTime())+
    serviceField('proof','接收凭据或退回原因'),'保存交接结果',
    p=>post('/api/seals',{...p,id:s.id,version:s.version}));
}

async function sealHistory(s){
  const rows=await api('/api/seal-history?id='+encodeURIComponent(s.id));
  const body=rows.map(e=>'<section class="seal-event"><h3>'+safe(e.action)+'</h3><p>'+
    safe('实际时间 '+e.actual.slice(0,16).replace('T',' ')+'（北京时间）')+'</p><dl>'+
    Object.entries(e.details).map(([k,v])=>'<dt>'+safe(k)+'</dt><dd>'+safe(v)+'</dd>').join('')+
    '<dt>依据</dt><dd>'+safe(e.proof)+'</dd></dl><small>'+safe('登记人 '+e.name+' · 记录于 '+new Date(e.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))+'</small></section>').join('');
  serviceDialog('印鉴交接与用印记录',sealHeading(s),body,'');
}

function renderSeals(board){
  const seals=board.seals.filter(s=>!selectedUnit()||s.unit===selectedUnit());
  const button=(s,action)=>'<button type="button" data-seal="'+s.id+'" data-action="'+action+'">'+action+'</button>';
  const rows=seals.map(s=>{
    const people=board.people[s.unit];
    let actions=[];
    if(s.pending){
      if(s.pending===ctx.employee)actions.push('办理接收');
      if(s.holder===ctx.employee)actions.push('撤回移交');
    }else if(!s.holder)actions.push('再次接收');
    else if(s.holder===ctx.employee)actions=['登记用印','发起移交','归还客户'];
    return [safe(ctx.units[s.unit]),'<strong>'+safe(s.name)+'</strong><small>'+safe(s.code)+'</small>',
      s.pending?'待 '+safe(people[s.pending])+' 接收':s.holder?'在管':'已归还客户',
      safe(s.holder?people[s.holder]||s.holder:'—'),[...actions,'查看记录'].map(a=>button(s,a)).join(' ')];
  });
  $('serviceBody').innerHTML='<section class="ledger"><div class="actions"><button type="button" class="primary" id="newSeal">接收并登记印鉴</button></div>'+
    (rows.length?serviceTable(['所属单位','印鉴与编号','交接状态','当前保管人','操作'],rows):
      '<p class="empty">当前范围还没有印鉴。收到实物后，点「接收并登记印鉴」建立台账。</p>')+'</section>';
  $('serviceBody').onclick=async e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.id==='newSeal')return sealForm('首次接收');
    const s=seals.find(s=>s.id===Number(b.dataset.seal));if(!s)return;
    const people=board.people[s.unit], action=b.dataset.action;
    try{
      if(action==='查看记录')await sealHistory(s);
      else if(action==='办理接收')sealReceive(s,people);
      else sealForm(action,s,people);
    }catch(err){reportError(err)}
  };
}
