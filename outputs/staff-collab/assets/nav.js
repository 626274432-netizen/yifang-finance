'use strict';
const workspaceNav = (() => {
  const groups = [
    {name:'工作区',icon:0,pages:[['home','工作概况'],['logs','办理记录']]},
    {name:'客户与收费',icon:1,pages:[['contracts','客户与合同'],['billing','服务收费']]},
    {name:'资料与交付',icon:4,pages:[['docs','资料交接'],['monthly','申报与交付']]},
    {name:'业务工单',icon:5,pages:[['invoice-orders','受托开票'],['registrations','工商代办'],['special-services','专项业务']]},
    {name:'财税风控',icon:2,pages:[['flows','四流与暂估'],['risks','风险复核'],['policy','财税政策']]},
    {name:'运营管理',icon:3,pages:[['approvals','协同与审批'],['seals','印鉴移交与使用']]}
  ];
  const titles=new Map(groups.flatMap(group=>group.pages));
  titles.set('invoices','业务工单');
  const legacy={clients:'contracts',months:'monthly',fees:'billing',office:'approvals',jobs:'invoices'};
  function mount(page){
    const current=legacy[page]||page;
    const nav=document.getElementById('nav');
    const owner=groups.find(g=>g.pages.some(([id])=>id===current))?.name||(current==='invoices'?'业务工单':'');
    const last=sessionStorage.getItem('yf-menu-page');
    const opened=last===current?sessionStorage.getItem('yf-menu'):(current==='home'&&!last?'':owner);
    sessionStorage.setItem('yf-menu-page',current);
    sessionStorage.setItem('yf-menu',opened||'');
    nav.replaceChildren();
    groups.forEach(({name,icon,pages},idx)=>{
      const group=document.createElement('button'), items=document.createElement('div');
      group.className='nav-group';group.type='button';group.setAttribute('aria-controls','nav-section-'+idx);
      group.innerHTML='<i aria-hidden="true" class="glyph glyph-'+icon+'"></i><span>'+name+'</span><b aria-hidden="true">›</b>';
      items.className='subnav';items.id='nav-section-'+idx;
      const expand=opened===name;
      group.setAttribute('aria-expanded',String(expand));items.hidden=!expand;
      group.onclick=()=>{
        const show=items.hidden;
        nav.querySelectorAll('.subnav').forEach(el=>el.hidden=true);
        nav.querySelectorAll('.nav-group').forEach(el=>el.setAttribute('aria-expanded','false'));
        if(show){items.hidden=false;group.setAttribute('aria-expanded','true')}
        sessionStorage.setItem('yf-menu',show?name:'');
      };
      pages.forEach(([id,title])=>{
        const link=document.createElement('a');link.href='/intake#'+id;link.textContent=title;
        if(id===current)link.setAttribute('aria-current','page');
        link.onclick=()=>drawer(false);
        items.append(link);
      });
      nav.append(group,items);
    });
  }
  function drawer(open){
    document.body.classList.toggle('nav-open',open);
    const button=document.getElementById('menuToggle');
    if(button)button.setAttribute('aria-expanded',String(open));
  }
  document.addEventListener('click',async e=>{
    if(e.target.closest('#menuToggle'))drawer(!document.body.classList.contains('nav-open'));
    if(e.target.closest('#shade'))drawer(false);
    if(e.target.closest('#logout')){
      const r=await fetch('/api/logout',{method:'POST',headers:{'X-Intake':'1'}});
      if(r.ok){sessionStorage.clear();location.replace('/intake')}
    }
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){drawer(false)}});
  return {mount,title:page=>titles.get(page)};
})();
