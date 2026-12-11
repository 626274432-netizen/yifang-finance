'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{chromium}=require('playwright');
const fixture=require('./contract-helper.cjs'),root=path.resolve(__dirname,'..');
(async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'yf-tariff-')),out=path.join(root,'evidence','fee-standard');
  const server=spawn('python3',['-B','-u',path.join(root,'server.py'),'--port','0','--local-group-test','--data-dir',temp]);
  let browser;const checks=[],errors=[],outside=[];
  try{
    const origin=(await once(server.stdout,'data'))[0].toString().trim();await fs.mkdir(out,{recursive:true});
    browser=await chromium.launch({headless:true,channel:'chrome'});
    async function login(id){
      const c=await browser.newContext({viewport:{width:1360,height:940}});
      await c.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();outside.push(r.request().url());return r.abort()});
      const p=await c.newPage();p.setDefaultTimeout(4000);p.on('pageerror',e=>errors.push(e.message));
      await p.goto(origin+'/login');await p.locator('[data-user="'+id+'"]').click();await p.getByRole('button',{name:'登录工作台'}).click();await p.locator('#metrics .metric').first().waitFor();return p;
    }
    const [lin,zhou,gm]=await Promise.all(['lin','zhou','liu'].map(login));
    async function api(p,url,body,status=200){
      const res=body?await p.request.post(origin+url,{headers:{Origin:origin,'X-Intake':'1'},data:body}):await p.request.get(origin+url);
      const data=await res.json();assert.equal(res.status(),status,JSON.stringify(data));return data;
    }
    const data=await api(lin,'/api/fee-standard');assert.equal(Object.keys(data.extras).length,11);
    await lin.goto(origin+'/intake#billing');await lin.getByRole('button',{name:'查看统一收费标准'}).click();
    await lin.locator('#details summary').nth(2).click();assert.match(await lin.locator('#details').innerText(),/3,600.00/);
    assert.equal((await lin.request.get(origin+'/api/fee-standard/image')).headers()['content-type'],'image/jpeg');
    await lin.locator('#detail').screenshot({path:path.join(out,'standard.png')});await lin.locator('#close').click();
    checks.push('收费页可打开三类代理业务、十一项其他服务和原图。');
    const category='代理记账（一般纳税人）';
    await fixture.upload(lin,'/api/fee-contract',{unit:'a',code:'QA-PRICE',scope:'虚构收费约定',start:'2026-01-01',template:'标准计费',zero:'88',category,discount:'100',mode:'按月后付'});
    const ledger=async()=> (await api(lin,'/api/fee-ledger')).contracts[0];
    const contract=await ledger();await fixture.sign(gm,zhou,contract,'2026-01-02');assert.ok(contract.tariff);
    async function billing(p){await p.goto(origin+'/intake#billing');await p.locator('#refreshService').click();await p.getByRole('button',{name:'起草账单'}).waitFor()}
    async function fill(p,values){const f=p.locator('#serviceForm');for(const [k,v] of Object.entries(values))await f.locator('[name="'+k+'"]').fill(v)}
    async function save(p){await p.locator('#serviceForm button[type=submit]').click();await p.locator('#detail').waitFor({state:'hidden'})}
    await billing(lin);await lin.getByRole('button',{name:'起草账单'}).click();
    await fill(lin,{period:'2026-01',due:'2026-01-28',sales:'0',unbilled:'100000',proof:'虚构未开票清单'});
    await lin.locator('#extraFees summary').click();
    for(const name of ['股权转让变更','工商年度公示','出纳业务'])await lin.locator('[data-extra="'+name+'"]').check();
    await lin.locator('[data-extra-row]').filter({has:lin.locator('[data-extra="股权转让变更"]')}).locator('[name^=price]').fill('1800');
    await lin.waitForFunction(()=>document.querySelector('[name=months]').value==='1');await save(lin);
    let bill=(await ledger()).bills[0];assert.equal(bill.status,'待核定');assert.equal(bill.unpaid,0);assert.equal(bill.upcoming,false);
    assert.ok((await api(lin,'/api/tasks')).some(t=>t.key===bill.id&&t.label.includes('核定收费')));
    await api(zhou,'/api/fee-determine',{bill:bill.id,annual:'3600',proof:'不是经办人'},400);
    await lin.getByRole('button',{name:'按合同核定'}).click();await fill(lin,{annual:'3600',proof:'虚构合同第 2 条'});await save(lin);
    bill=(await ledger()).bills[0];assert.equal(bill.amount,220000);assert.equal(bill.status,'待复核');assert.equal(bill.unpaid,0);
    await billing(zhou);await zhou.getByRole('button',{name:'复核账单'}).click();await fill(zhou,{proof:'虚构按月代理费300、股转1800、公示0、出纳100'});await save(zhou);
    assert.equal((await ledger()).unpaid,220000);
    checks.push('未开票但有收入先留待核定，原经办人填合同年费和条款，他人复核后出账。股转 1800、公示 0、出纳 100 与当月代理费 300 合计 2200 元。');
    const next={contract:contract.id,activity:'有经营业务',period:'2026-02',due:'2026-02-28',sales:'30000000',unbilled:'1000000',months:'2',proof:'虚构累计收入'};
    await api(lin,'/api/fee-draft',next);bill=(await ledger()).bills[0];assert.equal(bill.status,'待核定');
    await api(lin,'/api/fee-review',{bill:bill.id,decision:'批准',proof:'跳过核定'},403);
    await api(lin,'/api/fee-determine',{bill:bill.id,annual:'43200',proof:'虚构补充条款，供计算测试'});
    bill=(await ledger()).bills[0];assert.equal(bill.amount,690000);
    await api(zhou,'/api/fee-review',{bill:bill.id,decision:'批准',proof:'重新核算'});
    checks.push('累计 3100 万元不自动取整，核定年费后累计重算只扣前期代理费，前期已出账的专项费用不重复扣减。');
    await api(lin,'/api/fee-draft',{...next,period:'2026-03',months:'3',sales:'34999999.99',unbilled:'0.01'});
    bill=(await ledger()).bills[0];assert.equal(bill.status,'待复核');assert.equal(bill.amount,405000);
    checks.push('累计已开票与未开票收入合计恰好 3500 万元，取年费 45000 元。');
    // A second contract for this same company has its own category and discount.
    await fixture.upload(lin,'/api/fee-contract',{unit:'a',code:'QA-85',scope:'虚构合同第六条',start:'2026-01-01',template:'标准计费',zero:'88',category:'代理记账（小规模纳税人）',discount:'85',mode:'按月后付'});
    const getAccount=async()=>(await api(lin,'/api/fee-ledger')).contracts.find(c=>c.code==='QA-85');
    const other=await getAccount();await fixture.sign(gm,zhou,other,'2026-01-02');
    await lin.goto(origin+'/intake#billing');await lin.locator('#refreshService').click();
    const account=lin.locator('[data-account="'+other.id+'"]');
    await account.getByRole('button',{name:'查看合同折后价'}).click();
    const target=lin.locator('#feePriceTable');
    assert.equal(await lin.locator('#feePriceContract').inputValue(),String(other.id));
    await target.getByText('代理费折扣 85%').waitFor();
    const tier=target.locator('tr').filter({has:lin.getByText('6,000.00',{exact:true})});
    assert.deepEqual(await tier.locator('td').allTextContents(),['0 万元 ＜ 累计金额 ≤ 50 万元','500.00','6,000.00','425.00','5,100.00']);
    await lin.locator('#detail').screenshot({path:path.join(out,'discount.png')});
    await lin.locator('#feePriceContract').selectOption(String(contract.id));
    await target.getByText('代理费折扣 100%').waitFor();
    assert.equal(await target.getByText('5,100.00',{exact:true}).count(),0);
    await lin.locator('#feePriceContract').selectOption('');assert.equal(await target.locator('summary').count(),3);
    await lin.locator('#close').click();
    const base={contract:other.id,activity:'有经营业务',period:'2026-01',due:'2026-01-31',proof:'虚构合同八五折试算',sales:'500000',months:'1'};
    await api(lin,'/api/fee-draft',{...base,extras:[{name:'出纳业务',price:'100',qty:1}]});
    let verified=(await getAccount()).bills[0];assert.equal(verified.amount,52500);
    await api(zhou,'/api/fee-review',{bill:verified.id,decision:'批准',proof:'代理费425、另计出纳100'});
    await lin.locator('#refreshService').click();await account.locator('[data-notice]').click();
    assert.match(await lin.locator('[name=body]').inputValue(),/代理费折扣 85%/);
    await lin.locator('#close').click();
    await api(lin,'/api/fee-draft',{contract:other.id,activity:'零申报',period:'2026-02',due:'2026-02-28',proof:'虚构零申报约定'});
    verified=(await getAccount()).bills[0];assert.equal(verified.amount,8800);
    checks.push('同单位两份标准合同分别显示 85% 和 100%。年标准价 6000 元按八五折为 5100 元，折后月费 425 元；另计的出纳 100 元使账单合计 525 元。零申报按签约价 88 元。');
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    await fs.writeFile(path.join(out,'checks.json'),JSON.stringify({verified:new Date().toISOString(),checks,outside,errors},null,2));
    console.log(checks.join('\n'));
  }finally{if(browser)await browser.close();server.kill();await once(server,'exit');await fs.rm(temp,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
