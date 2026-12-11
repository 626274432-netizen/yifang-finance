'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events'),{createHash}=require('node:crypto');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),evidence=path.join(root,'evidence');
const digest=raw=>createHash('sha256').update(raw).digest('hex');
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-batch-qa-'));let proc,browser;
 const results=[],outside=[],errors=[];const pass=text=>{results.push(text);console.log('通过',text)};
 try{
  execFileSync(process.env.QA_PYTHON||'/Users/hamburger/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',[path.join(__dirname,'fixtures.py'),temp]);
  proc=spawn('python3',['-B',path.join(root,'server.py'),'--port','0','--data-dir',temp],{stdio:['ignore','pipe','inherit']});
  const [ready]=await once(proc.stdout,'data'); const origin=ready.toString().trim();
  browser=await chromium.launch({executablePath:process.env.QA_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1280,height:900},serviceWorkers:'block'});
  await context.route('**/*',async r=>{
    const target=new URL(r.request().url());
    if(target.origin===origin)return r.continue();
    outside.push(target.origin);await r.abort();
  });
  await context.routeWebSocket('**/*',w=>{outside.push('websocket');w.close()});
  const pdf=await fs.readFile(path.join(temp,'sample.pdf')),png=await fs.readFile(path.join(temp,'sample.png'));
  const entry=(name,buf)=>({name,size:buf.length,b64:buf.toString('base64')});
  const mocks={pdf:entry('演练扫描件-01.pdf',pdf),image:entry('演练扫描件-02.png',png),unknown:entry('演练清单.txt',Buffer.from('这是一份没有抬头的演练清单')),retry:entry('重试原件.txt',Buffer.from('需要重试的演练资料 青禾咨询有限公司'))};
  await context.addInitScript(fixtures=>{
   window.mockState={picked:[],fail:[],seen:[],entry:'group_chat_tools',room:'qa-shared'};
   window.ww={
    async register(opts){window.mockState.registered=opts.jsApiList},
    async getContext(){return {entry:window.mockState.entry}},
    async getCurExternalChat(){return {chatId:window.mockState.room}},
    async chooseMessageFile(params){
     const m=window.mockState;m.seen.push(['choose',params.type]);
     if(m.cancel){m.cancel=false;throw {errMsg:'chooseMessageFile:cancel'}}
     return {tempFiles:m.picked.map(id=>({name:fixtures[id].name,size:fixtures[id].size,time:1760000000,localId:id}))};
    },
    async getLocalFileData({localId}){
     const m=window.mockState;m.seen.push(['read',localId]);
     if(m.fail.includes(localId)){m.fail=m.fail.filter(x=>x!==localId);throw {errMsg:'no such file'}}
     return {localData:fixtures[localId].b64};
    }
   };
  },mocks);
  const p=await context.newPage();p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
  const get=()=>p.evaluate(()=>fetch('/api/documents').then(r=>r.json()));
  const expectText=(id,value)=>p.waitForFunction(([id,value])=>document.getElementById(id).textContent.includes(value),[id,value],{timeout:45000});
  const native=async(ids,type='file',fail=[])=>{
   await p.evaluate(([ids,fail])=>{mockState.picked=ids;mockState.fail=fail},[ids,fail]);await p.locator('#wecom').click();
   await p.locator('[data-pick="'+type+'"]').click();
  };
  const card=id=>p.locator('article[data-id="'+id+'"]');
  async function confirm(id,unit){await card(id).locator('[data-unit]').selectOption(unit);await card(id).locator('[data-confirm]').click();await card(id).locator('[data-confirm]').waitFor({state:'detached'})}
  await p.goto(origin+'/suite/suite.html#docs');await p.getByRole('link',{name:'打开批量收件'}).click();await expectText('employee','演练会计');
  assert.equal(await p.locator('#room').inputValue(),'qa-shared');assert(await p.locator('#room').isDisabled());assert(await p.locator('#wecom').isEnabled());
  await p.locator('#month').fill('2026-10');
  assert((await p.evaluate(()=>mockState.registered)).includes('getLocalFileData'));
  pass('从隔离工作台资料交接进入，按模拟企微上下文绑定多主体群');
  await native(['pdf','unknown']);await expectText('notice','待确认 2 份');
  let docs=await get(),pdfDoc=docs.find(x=>x.name===mocks.pdf.name);
  assert.deepEqual(pdfDoc.hints,['a']);assert.equal(pdfDoc.hash,digest(pdf));assert.equal(pdfDoc.message_time,1760000000);
  const unknown=docs.find(x=>x.name===mocks.unknown.name);assert.deepEqual(unknown.hints,[]);assert.equal(await card(pdfDoc.id).locator('[data-unit]').inputValue(),'');
  await card(pdfDoc.id).locator('[data-confirm]').click();await expectText('notice','请逐份选择');
  pass('批量读取两份原件，PDF 正文税号匹配甲、无抬头待认领，未选单位不能归档');
  await native(['image'],'image');await expectText('notice','待确认 1 份');
  docs=await get();const img=docs.find(x=>x.name===mocks.image.name);
  assert.deepEqual(img.hints,['b']);assert.match(img.excerpt,/青禾咨询有限公司/);assert.equal(img.hash,digest(png));
  pass('模拟企微图片选件返回原始字节，实际 Mac OCR 从图片正文识别乙公司');
  await p.setViewportSize({width:390,height:844});await p.screenshot({path:path.join(evidence,'mobile-review.png'),fullPage:true});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await confirm(pdfDoc.id,'a');await confirm(img.id,'b');await p.reload();await expectText('employee','演练会计');await card(pdfDoc.id).waitFor();
  docs=await get();assert.equal(docs.find(r=>r.id===pdfDoc.id).company,'青禾商贸有限公司');assert.equal(docs.find(r=>r.id===img.id).unit,'b');assert.equal(docs.find(r=>r.id===unknown.id).status,'待确认');
  await card(img.id).locator('[data-detail]').click();
  const dl= p.waitForEvent('download');await p.getByRole('link',{name:'下载所选原件'}).click();
  const original=await dl;assert.equal(digest(await fs.readFile(await original.path())),digest(png));
  await p.locator('#close').click();
  pass('逐份归给甲乙、刷新保留，原件下载摘要逐字节一致，手机页面无横向溢出');
  await p.locator('#month').fill('2026-10');await native(['pdf']);await expectText('notice','待确认 1 份');
  const copy=(await get()).find(r=>r.hash===pdfDoc.hash&&r.id!==pdfDoc.id);await confirm(copy.id,'a');
  assert.equal((await get()).find(r=>r.id===copy.id).origin,pdfDoc.id);
  pass('同单位、月份、内容再次确认时保留重复记录并关联原档');
  await native(['unknown','retry'],'file',['retry']);await expectText('notice','1 份未完成');
  const pre=(await get()).length;await p.locator('[data-retry]').click();await expectText('notice','已接收 1 份，待确认 1 份，已归档 0 份，重复 0 份。');
  await p.waitForFunction(()=>!document.querySelector('[data-retry]'));assert.equal((await get()).length,pre+1);
  await p.evaluate(()=>mockState.cancel=true);await native([]);await expectText('notice','已取消选件');assert.equal((await get()).length,pre+1);
  pass('同批读取失败不丢失成功件，单份重试及用户取消均符合预期');
  await p.setViewportSize({width:1280,height:900});await p.goto(origin+'/suite/suite.html#docs');await p.getByRole('link',{name:'打开批量收件'}).waitFor();
  await p.waitForFunction(()=>document.querySelector('#content').innerText.includes('已归档 2 份'));
  pass('返回资料交接页可见共享收件台账统计');
  const c2=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  await c2.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(outside.push(r.request().url()),r.abort()));
  const other=await c2.newPage();other.on('pageerror',e=>errors.push(e.message));
  await other.goto(origin+'/intake');await other.locator('#room').selectOption('qa-single');await other.locator('#month').fill('2026-10');
  await other.locator('#files').setInputFiles(path.join(temp,'sample.xlsx'));await other.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已归档 1 份'));
  const rec=await other.evaluate(()=>fetch('/api/documents').then(r=>r.json()));const x=rec.find(r=>r.name==='sample.xlsx');assert.equal(x.unit,'c');assert.equal(x.kind,'对账单');
  assert(rec.some(r=>r.id===pdfDoc.id&&r.unit==='a'));
  await other.locator('[data-detail]').first().click();await other.locator('dialog[open] h3').first().waitFor();await other.screenshot({path:path.join(evidence,'archive-proof.png')});
  pass('第二个空白浏览器使用同一独立数据库；单主体群按 Excel 正文自动识别、分类、归档并留痕');
  await c2.close();assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  pass('两张页面在测试中只访问本次随机回环端口，未接触生产接口或企微服务');
  await fs.writeFile(path.join(evidence,'browser-results.json'),JSON.stringify({at:new Date().toISOString(),native:'模拟企微客户端返回，未使用企微账号',checks:results,outside,errors},null,2));
 }finally{
   if(browser)await browser.close();
   if(proc){const stopped=once(proc,'exit');proc.kill();await stopped}
   await fs.rm(temp,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1});
