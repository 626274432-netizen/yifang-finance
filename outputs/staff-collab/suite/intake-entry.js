'use strict';
const previousIntakeView=views.docs;
let staffIntakeRows=[];
views.docs=()=>{
  const company=filter?un(filter):'';
  const files=staffIntakeRows.filter(r=>!company||r.company===company);
  const count=status=>files.filter(r=>r.status===status).length;
  return panel('员工批量选件', row('隔离收件台账 · 待确认 '+count('待确认')+' 份 · 已归档 '+count('已归档')+' 份',
    '<a class="primary" href="/intake#docs">打开批量收件</a> <a href="/intake#docs" id="shareManual">手动录入资料（共享台账）</a>')+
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

const otherJobViews=views.jobs;
views.jobs=()=>panel('受托开票',row('辅助会计登记委托，主办会计核对开票，按服务单位共享办理记录。',
  '<a class="primary" href="/intake#invoice-orders">进入多人开票工单</a>'))+otherJobViews();

const localMonths=views.months, localFees=views.fees;
views.months=()=>panel('月度客户进度',row('按单位和月份查看缺件、经办、复核和交付凭据。','<a class="primary" href="/intake#monthly">进入月度进度表</a>'))+localMonths();
views.fees=()=>panel('共享收费台账',row('按单位和合同登记预收、复核账单并查看续费及逾期提醒。下方单机演练记录单独保存。',
  '<a class="primary" href="/intake#billing">进入共享收费台账</a>'))+localFees();

document.addEventListener('click',event=>{
  if(event.target.closest('#shareManual, #goManual'))sessionStorage.setItem('yf-enter-manual','1');
});
