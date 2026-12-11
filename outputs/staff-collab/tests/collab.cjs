'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'evidence');
const results=[],outside=[],errors=[];
const step=name=>{results.push(name);console.log('通过',name)};
const snap=(page,name)=>page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
async function run(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-collab-qa-'));let browser,server;
 try{
  execFileSync(process.env.QA_PYTHON||'/Users/hamburger/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',[path.join(__dirname,'fixtures.py'),temp]);
  server=spawn('python3',['-B',path.join(root,'server.py'),'--port','0','--data-dir',temp],{stdio:['ignore','pipe','inherit']});
  const [ready]=await once(server.stdout,'data'),origin=ready.toString().trim();
  browser=await chromium.launch({executablePath:process.env.QA_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  async function session(mobile=false){
   const c=await browser.newContext({locale:'zh-CN',viewport:mobile?{width:390,height:844}:{width:1330,height:940},isMobile:mobile,deviceScaleFactor:1,serviceWorkers:'block'});
   await c.route('**/*',async r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outside.push(r.request().url());await r.abort()});
   await c.routeWebSocket('**/*',w=>{outside.push('websocket');w.close()});
   const p=await c.newPage();p.setDefaultTimeout(6500);p.on('pageerror',e=>errors.push(e.message));return p;
  }
  const a=await session(true),c=await session(),m=await session();
  const inputs={'a':{name:'商贸采购合同.pdf',raw:(await fs.readFile(path.join(temp,'sample.pdf'))).toString('base64')},
                'b':{name:'咨询服务合同.png',raw:(await fs.readFile(path.join(temp,'sample.png'))).toString('base64')}};
  await a.addInitScript(inputs=>{
    window.pickCalls=[];
    window.ww={
      register:async()=>{},getContext:async()=>({entry:'group_chat_tools'}),getCurExternalChat:async()=>({chatId:'qa-shared'}),
      chooseMessageFile:async({type})=>{window.pickCalls.push(type);return {tempFiles:Object.entries(inputs).map(([id,x])=>({name:x.name,size:atob(x.raw).length,localId:id,time:1795000000}))}},
      getLocalFileData:async({localId})=>({localData:inputs[localId].raw})
    };
  },inputs);
  async function login(p,user){
    await p.goto(origin+'/intake');await p.locator('[data-user="'+user+'"]').click();
    await p.getByRole('button',{name:'登录工作台'}).click();
    await p.locator('#metrics .metric').first().waitFor();assert.equal(await p.locator('.subnav a:visible').count(),0);
  }
  await Promise.all([login(a,'lin'),login(c,'chen'),login(m,'zhou')]);
  const api=(p,url,body)=>p.evaluate(async({url,body})=>{
    const opts=body?{method:'POST',headers:{'Content-Type':'application/json','X-Intake':'1'},body:JSON.stringify(body)}:undefined;
    const r=await fetch(url,opts);return {status:r.status,body:await r.json()};
  },{url,body});
  const period=await m.locator('#focusMonth').inputValue();
  assert.deepEqual(await Promise.all([a,c,m].map(async p=>(await api(p,'/api/context')).body.employee)),['lin','chen','zhou']);
  const unitA=m.locator('[data-company="a"]'),unitB=m.locator('[data-company="b"]');
  assert.match(await unitA.innerText(),/尚缺 3 项/);assert.match(await unitB.innerText(),/尚缺 2 项/);
  assert.match(await m.locator('[data-company="c"]').innerText(),/本月未设清单/);
  step('三个独立账号同时登录；主管初始清单为两家共五项，未设清单的单位单列');
  const group=(p,name)=>p.getByRole('button',{name,exact:true});
  const menus=[
    ['工作区',['工作概况','办理记录']],['客户与收费',['客户与合同','服务收费']],
    ['资料与交付',['资料交接','申报与交付']],['业务工单',['受托开票','工商代办','专项业务']],
    ['财税风控',['四流与暂估','风险复核','财税政策']],['运营管理',['协同与审批','印鉴移交与使用']]
  ];
  assert.equal(await m.locator('#nav .nav-group').count(),menus.length);
  for(const [name,links] of menus){
    await group(m,name).click();
    assert.deepEqual(await m.locator('.subnav a:visible').allTextContents(),links);
    for(const title of links){
      const link=m.getByRole('link',{name:title,exact:true});
      await link.click();
      await m.locator('#nav [aria-current=page]:visible').filter({hasText:title}).waitFor();
      const heading=title==='服务收费'?'服务收费台账':title;
      await m.getByRole('heading',{level:1,name:heading,exact:true}).waitFor();
      if(name==='业务工单')assert.equal(await m.locator('#invoicePane > section:visible').count(),1);
    }
  }
  await group(m,'资料与交付').click();await m.getByRole('link',{name:'资料交接',exact:true}).click();
  await m.locator('#oldLedger').click();await m.getByRole('button',{name:'导出交接清单'}).waitFor();
  await m.getByRole('link',{name:'打开批量收件'}).click();await m.locator('#records').waitFor();
  await group(m,'资料与交付').click();assert.equal(await m.locator('.subnav a:visible').count(),0);
  await group(m,'工作区').click();await m.getByRole('link',{name:'工作概况'}).click();await unitA.waitFor();
  step('六组菜单默认收起，每组两到三项；逐项打开十四个入口，三类工单各自显示办理区');
  await a.locator('#menuToggle').click();await group(a,'资料与交付').click();await a.getByRole('link',{name:'资料交接'}).click();
  await a.locator('#wecom').click();await a.locator('[data-pick="file"]').click();
  await a.waitForFunction(()=>document.getElementById('notice').textContent.includes('待确认 2 份'));
  const docs=(await api(c,'/api/documents')).body;assert.equal(docs.length,2);
  const docA=docs.find(d=>d.name.endsWith('.pdf')),docB=docs.find(d=>d.name.endsWith('.png'));
  assert.deepEqual(docA.hints,['a']);assert.deepEqual(docB.hints,['b']);
  assert.ok(docs.every(x=>x.actor==='lin'&&x.status==='待确认'&&x.unit===null));
  assert.deepEqual(await a.evaluate(()=>window.pickCalls),['file']);
  assert.equal(await a.locator('[data-confirm]').count(),0);
  await snap(a,'01-mobile-intake');
  step('手机尺寸通过模拟企微选件接口批量读入 PDF 和图片，实际提取 / OCR 均命中对应虚构单位，同群两份均待人工确认');
  const overview=()=>api(m,'/api/overview?period='+period);
  const before=(await overview()).body;assert.equal(before.pending['qa-shared'],2);
  assert.equal(before.units.flatMap(u=>u.items).filter(i=>i.files.length).length,0);
  assert.equal((await api(a,'/api/confirm',{id:docA.id,unit:'a',period})).status,403);
  assert.equal((await api(c,'/api/overview?period='+period)).status,403);assert.equal((await api(a,'/api/overview?period='+period)).status,403);
  
  const headers={'X-Intake':'1','Origin':origin,'X-File-Meta':encodeURIComponent(JSON.stringify({room:'qa-shared',period,name:'无权限.txt',source:'本机上传',requestId:'qa-forbidden'}))};
  assert.equal((await m.request.post(origin+'/api/import',{headers,data:'无权提交'})).status(),403);
  step('独立校验员工权限；辅助不能代确认、主管会计可读取本组报表、辅助不可读取、主管不能代收件，待确认文件不改变缺件');
  await c.getByRole('link',{name:'确认资料归属',exact:true}).click();await c.locator('.card').first().waitFor();
  const A=c.locator('.card').filter({hasText:docA.name}),B=c.locator('.card').filter({hasText:docB.name});
  async function selectItem(card,id,label){
    await card.locator('[data-unit]').selectOption(id);
    const item=card.locator('[data-item]');await item.locator('option',{hasText:label}).waitFor({state:'attached'});
    await item.selectOption({label});
  }
  await selectItem(A,'a','采购合同');
  await snap(c,'02-review');
  const aItem=Number(await A.locator('[data-item]').inputValue());
  assert.equal((await api(c,'/api/confirm',{id:docB.id,unit:'b',period,item:aItem})).status,400);
  await A.locator('[data-confirm]').click();
  await c.waitForFunction(()=>document.getElementById('notice').textContent.includes('青禾商贸有限公司'));
  await selectItem(B,'b','服务合同');await B.locator('[data-confirm]').click();
  await c.waitForFunction(()=>document.getElementById('notice').textContent.includes('青禾咨询有限公司'));
  await m.waitForFunction(()=>document.querySelector('[data-company="a"]')?.innerText.includes('尚缺 2 项')&&document.querySelector('[data-company="b"]')?.innerText.includes('尚缺 1 项'),{},{timeout:15000});
  assert.match(await unitA.innerText(),/销售发票/);assert.match(await unitA.innerText(),/基本户对账单/);
  assert.match(await unitB.innerText(),/银行回单/);assert.match(await unitB.innerText(),/收件 许会计/);assert.match(await unitB.innerText(),/宋会计/);
  await snap(m,'03-supervisor');
  step('主办电脑逐件确认两家单位，不允许用另一单位的应交项抵扣；主管在另一会话自动看到分别缺两项和一项及办理人');
  const detail=(await api(c,'/api/documents/'+docA.id)).body;
  assert.equal(detail.events[0].actorName,'许会计');assert.equal(detail.events.at(-1).actorName,'宋会计');
  const raw=await c.request.get(origin+'/api/documents/'+docA.id+'/original');assert.equal((await raw.body()).toString('base64'),inputs.a.raw);
  await a.locator('#wecom').click();await a.locator('[data-pick="file"]').click();
  await a.waitForFunction(()=>document.querySelectorAll('#records .card').length===4);
  const dup=(await api(c,'/api/documents')).body.filter(d=>d.status==='待确认');
  for(const d of dup){
   const unit=d.hints[0],item=before.units.find(u=>u.id===unit).items.find(i=>i.kind==='合同').id;
   assert.equal((await api(c,'/api/confirm',{id:d.id,unit,period,item})).body.status,'重复交接');
  }
  assert.equal((await overview()).body.units.flatMap(u=>u.items).filter(i=>i.files.length).length,2);
  assert.equal((await api(c,'/api/confirm',{id:docA.id,unit:'a',period,item:aItem})).body.status,'已归档');
  await m.reload();await unitA.waitFor();assert.match(await unitA.innerText(),/尚缺 2 项/);
  step('下载原件逐字节相同，查看双人办理时间线；重复件和重试不增加已交项目，刷新后记录保留');
  await m.locator('#newItem').click();await m.locator('#itemForm [name=unit]').selectOption('c');
  await m.locator('#itemForm [name=label]').fill('基本户对账单');await m.locator('#itemForm [name=kind]').selectOption('对账单');
  await m.locator('#itemForm button').click();await m.waitForFunction(()=>document.querySelector('[data-company="c"]').innerText.includes('尚缺 1 项'));
  await m.locator('#unitFilter').selectOption('b');await m.waitForFunction(()=>document.querySelectorAll('[data-company]').length===1);
  assert.match(await m.locator('#brandName').innerText(),/青禾咨询/);assert.equal(await m.locator('[data-company="a"]').count(),0);
  await m.locator('#focusMonth').fill('2020-01');await m.waitForFunction(()=>document.querySelector('[data-company="b"]').innerText.includes('本月未设清单'));
  step('主管可给指定单位建月度清单并指定跟进人；切换服务单位联动左上名称，跨月独立统计');
  const plain=await session();await login(plain,'lin');await plain.locator('#goDocs').click();
  await plain.locator('#room').selectOption('qa-single');await plain.locator('#wecom').click();
  await plain.locator('[data-sample]').first().check();await plain.locator('[data-demo-import]').click();
  await plain.waitForFunction(()=>document.getElementById('notice').textContent.includes('已归档 1 份'));
  assert.equal((await overview()).body.units.find(u=>u.id==='c').items.filter(x=>x.files.length).length,0);
  await c.locator('#refresh').click();await c.getByRole('button',{name:/^全部 /}).click();
  const solo=c.locator('.card').filter({hasText:'云杉演练-销售发票.txt'});
  await solo.locator('[data-match]').click();
  await c.locator('#matchForm').waitFor();
  // The file is a sales invoice; it must not satisfy the missing bank statement.
  await c.locator('#close').click();
  await m.locator('#focusMonth').fill(period);await m.locator('#unitFilter').selectOption('c');
  await m.locator('#newItem').click();await m.locator('#itemForm [name=label]').fill('本月销售发票');
  await m.locator('#itemForm button').click();
  await m.waitForFunction(()=>document.querySelector('[data-company="c"]').innerText.includes('尚缺 2 项'));
  await solo.locator('[data-match]').click();await c.locator('#matchForm select').selectOption({label:'本月销售发票'});await c.locator('#matchForm button').click();
  await c.waitForFunction(()=>document.getElementById('notice').textContent.includes('已更新应交项目'));
  const cItems=(await overview()).body.units.find(u=>u.id==='c').items;
  assert.equal(cItems.find(x=>x.label==='基本户对账单').files.length,0);
  const matched=cItems.find(x=>x.label==='本月销售发票').files[0];
  assert.equal(matched.reviewer,'系统自动归档');assert.equal(matched.checkedBy,'宋会计');
  step('普通浏览器可手动勾选演练文件；单主体原件归档后可由主办补配月度清单，系统归档及人工核对分别留痕');
  await m.locator('#logout').click();await m.waitForURL('**/login');assert.equal((await api(m,'/api/documents')).status,403);
  const direct=await m.request.get(origin+'/suite/suite.html',{maxRedirects:0});assert.equal(direct.status(),302);
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  step('退出后不能读取台账；整个浏览器验收无外部请求、无页面脚本错误');
 }finally{
  if(browser)await browser.close();if(server){server.kill();await once(server,'exit').catch(()=>{})}await fs.rm(temp,{recursive:true,force:true});
 }
 await fs.writeFile(path.join(out,'checks.json'),JSON.stringify({at:new Date().toISOString(),results,outside,errors,tempRemoved:true},null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1});
