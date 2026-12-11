'use strict';
function specialtyTable(board){
  const rows=board.jobs.filter(j=>!selectedUnit()||selectedUnit()===j.unit);
  $('specialNew').innerHTML=Object.entries(board.types).map(([k,t])=>'<button data-special="'+safe(k)+'">'+safe(t.name)+'</button>').join(' ');
  $('specialList').innerHTML=rows.length?serviceTable(['单位','专项服务','属期','经办／复核','当前节点','操作'],rows.map(j=>[safe(ctx.units[j.unit]),safe(board.types[j.kind].name),safe(j.period),safe(j.ownerName+'／'+j.reviewName),safe(j.next),'<button data-open="'+j.id+'">查看与办理</button>'])):'<p class="empty">当前范围暂无专项工单。</p>';
  $('specialNew').onclick=e=>{const k=e.target.closest('button')?.dataset.special;if(k)createSpecial(k,board.types[k]).catch(reportError)};
  $('specialList').onclick=e=>{const id=e.target.closest('button')?.dataset.open;if(id)specialDetail(board.jobs.find(j=>j.id===Number(id)),board.types)};
}
async function createSpecial(kind,t){
  const data=await api('/api/fee-ledger');
  const form=serviceDialog(t.name,'',serviceSelect('unit','服务单位',[['','请选择'],...Object.entries(ctx.units)],selectedUnit())+'<div id="specialPeople"></div>'+
    serviceField('period',t.periodLabel,t.period==='month'?'month':'text')+serviceField('due','约定期限','date')+serviceSelect('scopeDecision','本项业务的受托依据',[['','请核对约定范围'],['合同已包含','签约服务范围已包含'],['另行书面委托','已有补充约定或书面委托'],['待补委托','范围未确认，待补委托']])+serviceField('proof','对应合同条款或补充委托凭据'),
    '创建专项工单',p=>post('/api/special-job',{...p,kind}));
  const change=()=>{
    const u=form.elements.unit.value;
    const owners=Object.entries(fieldBoard?.owners[u]||{}).filter(([id])=>ctx.canSupervise||id===ctx.employee);
    const leads=Object.entries(ctx.reviewers).filter(([,v])=>v.supervisor&&Object.values(v.groups).some(units=>units.includes(u))).map(([id,v])=>[id,v.name]);
    const cs=data.contracts.filter(c=>c.unit===u&&canBill(c));
    $('specialPeople').innerHTML=serviceSelect('contract','已签服务合同',cs.length?cs.map(c=>[c.id,c.code]):[['','请先完成该单位合同签约归档']])+'<p id="specialScope" class="muted"></p>'+serviceSelect('owner','经办人',owners,ctx.employee)+serviceSelect('reviewer','独立复核人',leads);
    const showScope=()=>{
      const c=cs.find(row=>String(row.id)===form.elements.contract.value);
      $('specialScope').textContent=c?'合同服务范围 · '+(c.flow.scope||'历史合同，请核对原件'):'';
    };
    form.elements.contract.onchange=showScope;showScope();
  };
  form.elements.unit.onchange=change;change();
}
function specialDetail(j,types){
  const t=types[j.kind],review=j.stage===1,can=j.assignee===ctx.employee&&j.next!=='已签收';
  const history=j.history.map(e=>'<p>'+safe(stamp(e.at)+' · '+e.name+' · '+e.action+' · '+e.proof)+'</p>').join('');
  const data=j.data;
  const head='<p>'+safe(ctx.units[j.unit]+' · '+j.period+' · '+j.basis)+'</p><p>'+safe('经办 '+j.ownerName+' · 复核 '+j.reviewName+' · 截止 '+j.due)+'</p>'+
    (Object.keys(data).length?'<details open><summary>'+safe(t.result)+'</summary>'+t.fields.filter(([k])=>data[k]).map(([k,l])=>'<p>'+safe(l+' · '+data[k])+'</p>').join('')+(data.summary?'<p>'+safe(data.summary)+'</p>':'')+'</details>':'')+
    '<details><summary>办理留痕</summary>'+history+'</details>';
  let inputs='';
  if(can&&j.stage===0)for(const [k,label,type] of t.fields){
    if(Array.isArray(type)){inputs+=serviceSelect(k,label,selectOptions(type),data[k]);continue}
    if(type==='staff?'){inputs+='<label>'+safe(label)+'<select name="'+k+'">'+choices([['','无'],...Object.entries(fieldBoard?.owners[j.unit]||{})],data[k])+'</select></label>';continue}
    const optional=type.endsWith('?')||type==='payroll', num=['signed','amount'].includes(type),multi=type==='payroll'||type==='textarea';
    const tagtype=num?'number':type.replace('?','');
    inputs+='<label>'+safe(label)+(type==='payroll'?'<small>人员编号 | 姓名 | 应发工资 | 个人社保 | 个人公积金 | 已核个税 | 其他扣款</small>':'')+
      (multi?'<textarea name="'+k+'" rows="3" maxlength="'+(type==='payroll'?40000:1500)+'" '+(optional?'':'required')+'>'+safe(data[k]||'')+'</textarea>':
        '<input name="'+k+'" type="'+tagtype+'" '+(optional?'':'required')+' '+(num?'step=".01"':'')+' value="'+safe(data[k]||'')+'">')+'</label>';
  }
  if(can&&review)inputs+=serviceSelect('decision','复核结论',selectOptions(['独立复核','退回补正']));
  if(can)inputs+=serviceField('proof',t.steps.find(s=>s[1]===j.next)?.[2]||'本次办理依据、结论或实际企微凭据');
  serviceDialog(t.name+' · '+j.next,head,inputs,can?'保存本节点':'',p=>post('/api/special-job',{id:j.id,version:j.version,action:p.decision||j.next,fields:p,proof:p.proof}));
}
