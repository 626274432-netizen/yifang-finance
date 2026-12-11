try {
  db = init();
  savedVersion=localStorage.getItem(key);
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
