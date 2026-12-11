const users={lin:'lin-demo',chen:'chen-demo',zhou:'zhou-demo',liu:'liu-demo'};
document.querySelectorAll('[data-user]').forEach(button=>button.onclick=()=>{
  document.querySelectorAll('[data-user]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  document.getElementById('user').value=button.dataset.user;
  document.getElementById('password').value=users[button.dataset.user];
});
document.getElementById('loginForm').onsubmit=async e=>{
  e.preventDefault();
  const button=e.target.querySelector('[type=submit]');
  button.disabled=true;
  try{
    const res=await fetch('/api/login',{method:'POST',headers:{'X-Intake':'1','Content-Type':'application/json'},body:JSON.stringify({user:document.getElementById('user').value,password:document.getElementById('password').value})});
    if(!res.ok)throw new Error((await res.json()).error);
    sessionStorage.removeItem('yf-menu');
    sessionStorage.removeItem('yf-menu-page');
    sessionStorage.removeItem('yf-scope');
    location.replace('/intake#home');
  }catch(err){document.getElementById('error').textContent=err.message}
  finally{button.disabled=false}
};
