'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict'), fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const root=path.resolve(__dirname,'..');
(async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-seals-'));
  const out=path.join(root,'evidence','seals');
  await fs.mkdir(out,{recursive:true});
  const server=spawn('python3',['-B','-u','-c',"import server; server.DEMO['staff']['lin']['units']=['a']; server.main()",
    '--local-group-test','--port','0','--data-dir',temp],{cwd:root});
  let browser;
  try{
    const origin=(await once(server.stdout,'data'))[0].toString().trim();
    assert.ok((await(await fetch(origin+'/api/health')).json()).localGroupTest);
    browser=await chromium.launch({channel:'chrome'});
    const outside=[],errors=[];
    async function login(id){
      const ctx=await browser.newContext({viewport:{width:1320,height:900},serviceWorkers:'block',timezoneId:'Asia/Shanghai'});
      await ctx.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outside.push(r.request().url());return r.abort()});
      const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(5500);
      await p.goto(origin+'/login');await p.locator('[data-user="'+id+'"]').click();await p.locator('#loginForm button').click();
      await p.locator('#metrics .metric').first().waitFor();return p;
    }
    const [helper,maker,lead,gm]=await Promise.all(['lin','chen','zhou','liu'].map(login));
    const btn=(p,name)=>p.getByRole('button',{name,exact:true});
    async function form(p,values){
      const f=p.locator('#serviceForm');
      for(const [k,v] of Object.entries(values)){
        const el=f.locator('[name="'+k+'"]');
        if(await el.evaluate(e=>e.tagName)==='SELECT')await el.selectOption(v);else await el.fill(v);
      }
      await f.locator('[type=submit]').click();await p.locator('#detail').waitFor({state:'hidden'});
    }
    async function api(p,route,data,status=200){
      const url=origin+'/api/'+route;
      const r=data?await p.request.post(url,{headers:{Origin:origin,'X-Intake':'1'},data}):await p.request.get(url);
      const body=await r.json();assert.equal(r.status(),status,JSON.stringify(body));return body;
    }
    await btn(helper,'运营管理').click();await helper.getByRole('link',{name:'印鉴移交与使用'}).click();
    await helper.getByText(/当前范围还没有印鉴/).waitFor();
    await btn(helper,'接收并登记印鉴').click();
    const fixture={unit:'a',name:'虚构财务专用章',code:'QA-SEAL-01',contact:'虚构客户代表甲',proof:'测试交接单 J-01'};
    await form(helper,fixture);
    const seal=(await api(helper,'seals')).seals[0], {id}=seal;
    const timeNow=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,16);
    const actual=seal.since.slice(0,16);
    const transfer={id,version:1,action:'发起移交',recipient:'chen',purpose:'虚构办件',proof:'J-02',actual};
    await api(helper,'seals',{...fixture,action:'首次接收',actual},400);
    const other=await api(gm,'seals',{...fixture,unit:'b',action:'首次接收',actual});
    assert.ok(other.id!==id);
    assert.equal((await api(helper,'seals')).seals.length,1);
    await api(helper,'seal-history?id='+other.id,null,403);
    await api(gm,'seals',{...transfer,id:other.id,recipient:'lin'},403);
    await btn(helper,'发起移交').click();
    await form(helper,{recipient:'chen',purpose:'虚构银行办件',proof:'测试交接单 J-02'});
    await btn(helper,'撤回移交').waitFor();
    assert.equal((await api(lead,'seals')).seals.find(s=>s.id===id).holder,'lin');
    const acceptance={id,version:2,action:'确认接收',actual:timeNow(),proof:'收到实物'};
    await api(lead,'seals',acceptance,403);
    await api(helper,'seals',{...acceptance,action:'登记用印'},400);
    await maker.reload();
    await maker.locator('#taskBox .todo-row').filter({hasText:'接收印鉴'}).getByRole('button').click();
    await form(maker,{action:'确认接收',proof:'实物核对一致 J-03'});
    await api(maker,'seals',acceptance,400);
    const use={id,version:3,action:'登记用印',actual:timeNow(),proof:'虚构书面授权 A-01',usedBy:'chen',document:'虚构开户申请 QA-01',purpose:'变更银行信息',copies:'2'};
    await api(helper,'seals',use,403);await api(maker,'seals',{...use,copies:'0'},400);
    await maker.goto(origin+'/intake#seals');
    await maker.getByLabel('切换当前服务企业').selectOption('a');
    await btn(maker,'登记用印').click();await form(maker,Object.fromEntries(['document','purpose','copies','usedBy','proof'].map(k=>[k,use[k]])));
    await api(maker,'seals',use,400);
    await lead.goto(origin+'/intake#seals');await lead.getByLabel('切换当前服务企业').selectOption('a');
    await btn(lead,'查看记录').click();
    const used=lead.locator('.seal-event').filter({has:lead.getByRole('heading',{name:'登记用印',exact:true})});
    await used.getByText('虚构开户申请 QA-01',{exact:true}).waitFor();await used.getByText('2',{exact:true}).waitFor();
    await lead.screenshot({path:path.join(out,'history.png')});
    await btn(maker,'归还客户').click();await form(maker,{contact:'虚构客户领回人乙',proof:'虚构签收单 J-04'});
    await maker.getByText('已归还客户',{exact:true}).waitFor();
    await api(maker,'seals',{...use,version:5},400);
    await btn(maker,'再次接收').click();await form(maker,{contact:'虚构客户代表甲',proof:'测试交接单 J-05'});
    await btn(maker,'发起移交').click();await form(maker,{recipient:'lin',purpose:'演练退回',proof:'J-06'});
    await helper.reload();await btn(helper,'办理接收').click();await form(helper,{action:'退回移交',proof:'实物待补交'});
    const current=(await api(maker,'seals')).seals.find(s=>s.id===id);
    assert.equal(current.holder,'chen');assert.equal(current.pending,null);
    await api(maker,'seals',{...transfer,version:current.version,recipient:'lin',actual:timeNow()});
    await maker.reload();await btn(maker,'撤回移交').click();await form(maker,{proof:'客户改期'});
    const events=await api(gm,'seal-history?id='+id);
    assert.deepEqual(events.map(e=>e.action).reverse(),['首次接收','发起移交','确认接收','登记用印','归还客户','再次接收','发起移交','退回移交','发起移交','撤回移交']);
    assert.equal((await api(gm,'history?unit=a')).rows.filter(e=>e.category==='印鉴').length,10);
    assert.ok(!(await api(helper,'tasks')).some(t=>t.kind==='seal'));
    await gm.goto(origin+'/intake#seals');await gm.getByRole('columnheader',{name:'当前保管人'}).waitFor();
    await gm.locator('#serviceBody').screenshot({path:path.join(out,'register.png')});
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    await fs.writeFile(path.join(out,'checks.json'),JSON.stringify({test:'隔离虚构印鉴',events:events.reverse(),outside,errors},null,2));
    console.log('通过四岗隔离、同群不同单位、首页接收、退回与撤回、旧版本拦截、用印份数、归还及再次接收、审计记录。');
  }finally{if(browser)await browser.close();server.kill();await fs.rm(temp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
