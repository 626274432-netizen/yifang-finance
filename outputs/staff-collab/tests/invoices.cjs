'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {chromium} = require('playwright');
const root = path.resolve(__dirname,'..');
async function run() {
  const data = await fs.mkdtemp(path.join(os.tmpdir(),'yf-invoice-'));
  const retain=process.argv.includes('--keep-local-test-records');
  const server = retain?null:spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',data]);
  let browser;
  try {
    const origin=retain?'http://127.0.0.1:18848':(await once(server.stdout,'data'))[0].toString().trim(), errors=[], external=[];
    const health=await (await fetch(origin+'/api/health')).json();assert.ok(health.demo && health.localGroupTest);
    browser = await chromium.launch({channel:'chrome',headless:true});
    async function login(user){
      const context=await browser.newContext();
      await context.route('**/*', route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        external.push(route.request().url());return route.abort();
      });
      const p=await context.newPage();
      p.setDefaultTimeout(5500);p.on('pageerror',e=>errors.push(e.message));
      await p.goto(origin+'/intake');
      await p.locator('[data-user="'+user+'"]').click();
      await p.getByRole('button',{name:'登录工作台'}).click();
      await p.locator('#metrics .metric').first().waitFor();
      await p.getByRole('button',{name:'业务工单',exact:true}).click();
      return p;
    }
    const [assistant,lead,manager]=await Promise.all(['lin','chen','zhou'].map(login));
    const api=(p,url,data)=>p.evaluate(async({url,data})=>{
      const opts=data?{method:'POST',headers:{'Content-Type':'application/json','X-Intake':'1'},body:JSON.stringify(data)}:{};
      const r=await fetch(url,opts);
      return {status:r.status,data:await r.json()};
    },{url,data});
    async function jobs(p){
      await p.getByRole('link',{name:'受托开票',exact:true}).click();
      await p.getByRole('heading',{name:'受托开票',exact:true}).waitFor();
    }
    await Promise.all([assistant,lead,manager].map(jobs));
    await assistant.getByRole('button',{name:'登记企微委托'}).click();
    assert.equal(await assistant.getByLabel('受托单位').inputValue(),'');
    await assistant.getByLabel('受托单位').selectOption('a');
    await assistant.getByLabel('委托人及企微沟通依据').fill('隔离测试群 · 虚构联系人甲的委托');
    await assistant.getByLabel('购买方抬头').fill('虚构购买方甲');
    await assistant.getByLabel('委托含税金额').fill('128.50');
    await assistant.getByLabel('开票内容和客户要求').fill('隔离流程样例，无实际交易');
    await assistant.getByRole('button',{name:'提交委托'}).click();
    await assistant.locator('#detail').waitFor({state:'hidden'});
    const job=(await api(assistant,'/api/invoices')).data[0];
    assert.equal(job.amount,12850);
    const form={id:job.id,room:job.room,unit:job.unit,source:job.source,buyer:job.buyer,amount:'128.50',description:job.description,owner:job.owner};
    assert.equal((await api(assistant,'/api/invoices',form)).data.id,job.id);
    assert.equal((await api(assistant,'/api/invoices',{...form,unit:'c'})).status,400);
    const stepApi=(p,action,version)=>api(p,'/api/invoice-step',{id:job.id,action,version,note:'隔离校验'});
    assert.equal((await stepApi(assistant,'登票',1)).status,403);
    assert.equal((await stepApi(lead,'签收',1)).status,400);
    assert.equal((await stepApi(manager,'受理',1)).status,403);
    async function step(p,a,n){
      await p.getByRole('button',{name:'刷新工单'}).click();
      await p.locator('#invoiceList').getByRole('button',{name:'查看工单'}).click();
      await p.getByLabel('办理动作').selectOption(a);
      const form=p.locator('#details form');
      await form.locator('[name=note]').fill(n);
      if(a==='登票'){
        await form.locator('[name=number]').fill('QA-FICTION-0001');
        await form.locator('[name=original]').fill('隔离演练柜 / 虚构原件 01');
      }
      await form.getByRole('button',{name:'保存办理记录'}).click();
      await p.locator('#detail').waitFor({state:'hidden'});
    }
    await step(lead,'补件','缺交易合同，请补回');
    assert.equal((await stepApi(lead,'受理',1)).status,400);
    await step(assistant,'补回','虚构合同 A，隔离档案 01');
    await step(lead,'受理','已核对本单位委托、合同及资料');
    await step(lead,'登票','已核验虚构票号及归档位置');
    await step(assistant,'交付','模拟登记已发送给甲，凭据 QA-SEND');
    assert.equal((await api(manager,'/api/invoices')).data[0].status,'已发送待签收');
    await step(assistant,'签收','模拟甲已回复收到，凭据 QA-ACK');
    await manager.getByRole('button',{name:'刷新工单'}).click();
    await manager.locator('#invoiceList').getByRole('button',{name:'查看工单'}).click();
    const text=await manager.locator('#details').innerText();
    for(const token of ['已签收','许会计','宋会计','QA-ACK','QA-FICTION-0001'])assert.ok(text.includes(token),token);
    await manager.locator('#detail').screenshot({path:path.join(root,'evidence','invoice-review.png')});
    const retained=await api(manager,'/api/invoices');
    assert.equal(retained.data.length,1);assert.equal(retained.data[0].events.length,7);
    await manager.getByRole('button',{name:'关闭',exact:true}).click();
    await manager.getByLabel('切换当前服务企业').selectOption('b');
    await manager.getByText('当前范围暂无开票委托。').waitFor();
    await lead.getByRole('button',{name:'客户与收费',exact:true}).click();
    await lead.getByRole('link',{name:'服务收费',exact:true}).click();
    await lead.getByRole('link',{name:'打开单机收费演练'}).click();
    await lead.getByRole('button',{name:'2027 版合同计费依据'}).click();
    await lead.getByText('代理记账（小规模纳税人）',{exact:true}).click();
    assert.ok((await lead.locator('#fields').innerText()).includes('6,000.00'));
    await lead.reload();
    assert.ok(!(await lead.locator('body').innerText()).includes('待提供一方收费合同模板'));
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    const result={verifiedAt:new Date().toISOString(),mode:retain?'本机测试群留存账、三个独立会话':'本机测试群，独立临时数据库和三个独立浏览器会话',realMessages:0,
      assertions:['多主体服务群显式选单位','重复提交仅建一单','越权、跳步和过期版本被拒绝','发出与签收分别登记','主管按单位查看完整记录','收费页模板依据可展开，刷新后无旧提示'],job:retained.data[0]};
    await fs.writeFile(path.join(root,'evidence','invoice-collab.json'),JSON.stringify(result,null,2)+'\n');
    console.log(result.assertions.join(' / '));
  } finally {
    if(browser)await browser.close();
    if(server){server.kill();await once(server,'exit')}await fs.rm(data,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
