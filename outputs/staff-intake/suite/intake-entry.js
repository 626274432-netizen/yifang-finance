'use strict';
const previousIntakeView=views.docs;
let staffIntakeRows=[];
views.docs=()=>{
  const company=filter?un(filter):'';
  const files=staffIntakeRows.filter(r=>!company||r.company===company);
  const count=status=>files.filter(r=>r.status===status).length;
  return panel('员工批量选件', row('隔离收件台账 · 待确认 '+count('待确认')+' 份 · 已归档 '+count('已归档')+' 份',
    '<a class="primary" href="/intake">打开批量收件</a>')+
    files.slice(0,5).map(r=>row(E(r.name)+' · '+E(r.company||'待认领'),tag(r.status))).join(''))+previousIntakeView();
};
async function refreshStaffIntake(){
  try{
    const res=await fetch('/api/documents');
    if(res.ok){staffIntakeRows=await res.json();if(page==='docs')render()}
  }catch{}
}
addEventListener('pageshow',refreshStaffIntake);
addEventListener('focus',refreshStaffIntake);
