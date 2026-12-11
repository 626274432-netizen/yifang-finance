(async function(){
if(['#home',''].includes(location.hash) || location.hash==='#docs' && location.search!=='?ledger=1'){location.replace('/intake'+(location.hash||'#home'));return}
const res=await fetch('/api/context');
if(!res.ok){location.replace('/intake');return}
const employee=await res.json();
actor=employee.canApprove?staff[4]:employee.employee==='zhou'?staff[3]:employee.canReview?staff[1]:employee.canSupervise?staff[3]:staff[0];
$('employee').textContent=employee.name+' · '+employee.role;
try {
  db = init();
  savedVersion=localStorage.getItem(key);
  filter=db.units.find(u=>u.name===sessionStorage.getItem('yf-scope'))?.id||'';
  scan(db);
  render();
  let checkDate = day();
  const refreshDate = () => {
    if (checkDate === day() || $('modal').open) return;
    period = day().slice(0,7);
    db = init();
    savedVersion=localStorage.getItem(key);
    scan(db);
    render();
    checkDate = day();
  };
  window.addEventListener('focus', refreshDate);
  setInterval(refreshDate, 60000);
} catch (err) {
  $('content').textContent = '工作区暂不能打开，原数据未覆盖：'+err.message;
}

})();