'use strict';

const yuan = cents => '¥'+(cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const selectOptions = list => list.map(x=>[x,x]);
function serviceSelect(name,label,options,value=''){
  return '<label>'+safe(label)+'<select name="'+name+'" required>'+choices(options,value)+'</select></label>';
}
function serviceField(name,label,type='text',value='',step='0.01'){
  const attrs=type==='number'?' min="0" step="'+step+'"':'';
  return '<label>'+safe(label)+'<input required name="'+name+'" type="'+type+'" maxlength="500" value="'+safe(value)+'"'+attrs+'></label>';
}
function serviceTable(headings,rows){
  return '<div class="sheet-scroll"><table class="sheet"><thead><tr>'+headings.map(h=>'<th>'+safe(h)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(c=>'<tr>'+c.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function serviceDialog(title,header,body,button,submit){
  const details=$('details');
  details.innerHTML='<h2>'+safe(title)+'</h2>'+header+(button?'<form class="item-form" id="serviceForm">'+body+
    '<button class="primary" type="submit">'+safe(button)+'</button><p role="alert"></p></form>':body);
  if(!$('detail').open)$('detail').showModal();
  const form=$('serviceForm');
  if(form){
    form.onsubmit=async e=>{
      e.preventDefault();
      const send=form.querySelector('[type=submit]');
      send.disabled=true;
      try{
        await submit(Object.fromEntries(new FormData(form)));
        $('detail').close();
        if(!$('overview').hidden)await home();
        else if(!$('servicePane').hidden)await loadService();
        else if(!$('invoicePane').hidden)await loadJobPage();
        else await reload();
      }catch(error){form.querySelector('[role=alert]').textContent=why(error)}
      finally{send.disabled=false}
    };
  }
  return form;
}
function monthlyTable(units,period){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const rows=units.map(u=>{
    const plan=u.plan,missing=u.items.filter(i=>!i.files.length).map(i=>i.label);
    const docs=u.items.length?(missing.length?missing.join('、'):'已收齐'):'未设清单';
    const due=plan?.stage==='待交付'&&plan.filing?plan.filing.follow_due:plan?.due||'—';
    const late=plan&&!['已交付','已签收'].includes(plan.stage)&&due<today;
    let waiting=plan&&!['已交付','已签收'].includes(plan.stage)?(plan.stage==='待复核'?plan.reviewName:plan.ownerName):'';
    if(plan?.stage==='待交付'){
      const state=plan.reports[0]?.state;
      waiting=state==='已通过'?plan.ownerName:state==='待审核'?'主管会计或总经理审核':'主办会计编制';
    }
    return [safe(u.name),safe(docs),safe(plan?.ownerName||'待安排'),safe(plan?.reviewName||'—'),
      safe(due)+(late?'<br><span class="check-missing">已逾期</span>':''),safe(plan?.stage||'待安排')+(waiting?'<br><small>'+safe('待 '+waiting+' 处理')+'</small>':''),safe(plan?.delivery||'—'),
      '<button data-month-unit="'+safe(u.id)+'">'+(plan?monthlyButton(plan):ctx.canSupervise?'安排本月工作':'查看进度')+'</button> '+(plan?reportButton(u):ctx.canSupervise?'':'<small>请主管先安排本月工作</small>')];
  });
  return '<section class="ledger monthly-grid"><h2>月度客户进度 · '+safe(period)+'</h2>'+
    '<p><a href="/api/report-template" download>下载空白月报模板（Word）</a></p>'+(rows.length?serviceTable(['服务单位','尚缺资料','经办人','复核人','交付截止日','节点','交付凭据','操作'],rows):
      '<p class="empty">当前范围没有分配给你的月度工作。</p>')+'</section>';
}
function attachMonthly(el,units,period){
  for(const b of el.querySelectorAll('[data-report-unit]'))b.onclick=()=>reportPanel(units.find(u=>u.id===b.dataset.reportUnit),period);
  for(const button of el.querySelectorAll('[data-month-unit]')){
    button.onclick=()=>monthlyActions(units.find(u=>u.id===button.dataset.monthUnit),period);
  }
}
let feeData, serviceSeq=0;
function contractForm(existing){
  const prior=existing?.id?existing:null;
  const supplement=prior?.flow.status==='待补拟签稿';
  const units=[['','请选择签约单位'],...Object.entries(ctx.units)];
  const core='<p><a target="_blank" rel="noopener" href="/api/fee-standard/image">查看一方统一收费标准原表</a></p>'+serviceSelect('unit','签约单位',units,selectedUnit())+serviceField('code','合同编号')+serviceField('scope','服务范围、双方权责及拟定依据')+
    serviceField('start','合同起算日','date')+serviceSelect('template','签约模板',selectOptions(['固定计费','标准计费']))+
    serviceField('zero','零申报月费（元）','number')+'<div id="rateFields"></div>'+
    serviceSelect('mode','结算方式',selectOptions(['按月后付','预存抵扣','包期预付']))+'<div id="settleFields"></div>';
  const header=supplement?'<p class="ownership-warning">'+safe(prior.flow.events.at(-1).proof)+'</p><p>请对照拟签稿核对下方要点，补传文件后提交审批。</p>':'';
  const form=serviceDialog(supplement?'补传拟签稿':prior?'修订并重提合同':'拟定服务合同',header,contractMode(false,supplement)+core+
    (prior&&!supplement?serviceField('proof','修订说明'):'')+draftFileField(supplement),'提交总经理审批',data=>
    submitDraft(prior?'/api/contract-resubmit':'/api/fee-contract',prior?{...data,contract:prior.id,version:prior.flow.events.at(-1).id,unit:prior.unit}:data));
  bindContractMode(form,false);
  function rate(){
    $('rateFields').innerHTML=form.elements.template.value==='固定计费'?serviceField('active','有业务月费（元）','number'):
      serviceSelect('category','附件 1 客户类别',selectOptions(feeData.categories))+
      serviceField('discount','第六条第 2 款约定折扣（%，如九折填 90）','number');
    if(form.elements.discount){
      form.elements.discount.min='0.01';form.elements.discount.max='100';
    }
  }
  function settlement(){
    const mode=form.elements.mode.value;
    $('settleFields').innerHTML=mode==='预存抵扣'?serviceField('forecast','下期预计服务费（元）','number'):
      mode==='包期预付'?serviceField('expiry','包期服务结束日','date')+serviceField('leadDays','包期续费提前天数','number','7','1'):'';
  }
  if(prior){
    for(const [name,value] of Object.entries({unit:prior.unit,code:prior.code,start:prior.signed_from,scope:prior.flow.scope,template:prior.template,mode:prior.mode,zero:prior.zero_fee/100}))form.elements[name].value=value;
    form.elements.unit.disabled=true;form.elements.code.readOnly=true;
  }
  form.elements.template.onchange=rate;form.elements.mode.onchange=settlement;rate();settlement();
  if(prior)for(const [name,value] of Object.entries({active:prior.active_fee/100,category:prior.category,discount:prior.discount/100,forecast:prior.forecast/100,expiry:prior.expiry,leadDays:prior.lead_days})){
    if(form.elements[name])form.elements[name].value=value;
  }
}
function contractHeader(c){
  const terms=[ctx.units[c.unit],c.code,c.template,c.mode,c.tariff||'原签约标准'];
  if(c.template==='标准计费')terms.push(contractDiscount(c));
  return '<p>'+safe(terms.join(' · '))+'</p>';
}
function paymentForm(c){
  serviceDialog('登记实际到账',contractHeader(c),serviceSelect('channel','实际收款渠道',selectOptions(['银行转账','企微对外收款','其他凭据']))+serviceField('ref','唯一到账流水或收据编号')+
    serviceField('amount','到账金额（元）','number')+serviceField('from','覆盖起始月','month')+
    serviceField('to','覆盖结束月','month'),'保存到账并抵扣',p=>post('/api/fee-payment',{...p,contract:c.id}));
}
function optionalServices(list){
  return '<details id="extraFees"><summary>按合同另计的服务项目</summary><p>勾选本期已约定的项目。区间价格须填写本次约定单价。</p>'+
    Object.entries(list).map(([name,[low,high,unit,note]],i)=>'<div data-extra-row><label><input type="checkbox" data-extra="'+safe(name)+'"> '+safe(name)+' · '+safe(low===high?String(low):low+'–'+high)+' 元/'+safe(unit)+'</label>'+
      (note?'<small>'+safe(note)+'</small>':'')+'<div hidden data-extra-fields>'+serviceField('price'+i,'合同单价（元）','number',low===high?low:'')+serviceField('qty'+i,'本期数量','number',1,'1')+'</div></div>').join('')+'</details>';
}
function billForm(c){
  const form=serviceDialog('起草服务费账单',contractHeader(c),serviceField('period','服务账期','month')+
    serviceField('due','付款截止日','date')+serviceSelect('activity','本期业务状态',selectOptions(['有经营业务','零申报']))+
    '<div id="standardInputs"></div>'+(c.tariff?optionalServices(feeData.extras):'')+serviceField('proof','业务数据及计费依据'),'计算并送复核',
    p=>{
      const extras=[];
      for(const row of form.querySelectorAll('[data-extra-row]')){
        const selected=row.querySelector('[data-extra]');
        if(selected.checked)extras.push({name:selected.dataset.extra,price:row.querySelector('[name^=price]').value,qty:Number(row.querySelector('[name^=qty]').value)});
      }
      return post('/api/fee-draft',{...p,contract:c.id,extras});
    });
  for(const row of form.querySelectorAll('[data-extra-row]')){
    const cb=row.querySelector('[data-extra]'),fields=row.querySelector('[data-extra-fields]'),[price,qty]=fields.querySelectorAll('input');
    const [low,high,unit]=feeData.extras[cb.dataset.extra];
    price.min=low;price.max=high;price.readOnly=low===high;qty.min=1;qty.max=unit==='月'?1:999;qty.readOnly=unit==='月';
    const toggle=()=>{fields.hidden=!cb.checked;price.disabled=qty.disabled=!cb.checked};
    cb.onchange=toggle;toggle();
  }
  let request=0,basis;
  function explain(){
    const adjusted=basis&&Number(form.elements.months.value)!==Number(basis.suggested);
    form.elements.monthReason.required=Boolean(adjusted);
    form.elements.monthReason.parentElement.hidden=!adjusted;
  }
  async function estimate(){
    const ticket=++request, period=form.elements.period.value;
    if(!form.elements.months)return;
    basis=null;form.elements.months.value='';explain();
    $('basisSummary').textContent=period?'正在核对月份…':'请先选择服务账期。';
    if(!period)return;
    try{
      const result=await api('/api/month-basis?contract='+c.id+'&period='+encodeURIComponent(period));
      if(ticket!==request||!form.isConnected)return;
      basis=result;
      if(!form.elements.months.value)form.elements.months.value=basis.suggested;
      $('basisSummary').textContent=monthExplanation(basis);explain();
    }catch(e){if(ticket===request&&form.isConnected)$('basisSummary').textContent=why(e)}
  }
  function inputs(){
    request++;
    const standard=c.template==='标准计费'&&form.elements.activity.value==='有经营业务';
    $('standardInputs').innerHTML=standard?serviceField('sales','累计已开票金额（元）','number')+
      (c.tariff?serviceField('unbilled','累计未开票收入（元，不含已补开发票的收入）','number',0):'')+
      '<p class="muted" id="basisSummary"></p>'+serviceField('months','累计按档服务月数','number')+
      serviceField('monthReason','调整按档月数的依据'):'';
    if(standard){form.elements.months.oninput=explain;estimate()}
  }
  form.elements.period.onchange=estimate;
  form.elements.activity.onchange=inputs;inputs();
}
function monthExplanation(m){
  return '按档账期（含本期） '+m.included.join('、')+' · 已单列零申报 '+(m.excluded.join('、')||'无')+' · 建议 '+m.suggested+' 个月';
}
function billDetail(c,b){
  const input=JSON.parse(b.inputs), calendar=input.monthBasis;
  const detail=input.sales==null?'':'<p>'+safe('原始累计开票额 '+yuan(Math.round(Number(input.sales)*100))+' · '+c.category)+'</p>'+
    (calendar?'<p>'+safe(monthExplanation(calendar))+'</p>':'')+(input.monthReason?'<p>'+safe('月数调整依据 · '+input.monthReason)+'</p>':'');
  if(b.status==='待核定'){
    const mine=b.maker===ctx.employee;
    const item=contractHeader(c)+'<p>'+safe(b.period+' · '+b.basis)+'</p><p>'+safe('已开票 '+yuan(Math.round(Number(input.sales)*100))+' · 未开票收入 '+yuan(Math.round(Number(input.unbilled||0)*100)))+'</p>';
    const f=serviceDialog('按合同核定收费',item,mine?serviceSelect('decision','办理动作',selectOptions(['核定并送复核','撤回']))+serviceField('annual','按合同核定的年费（元，折扣前）','number')+serviceField('proof','合同条款及核定依据'):'',mine?'保存核定结果':'',v=>post('/api/fee-determine',{...v,bill:b.id}));
    if(f)f.elements.decision.onchange=()=>{f.elements.annual.disabled=f.elements.decision.value==='撤回'};
    return;
  }
  const summary=contractHeader(c)+'<p>'+safe(b.period+' · '+b.status+' · '+yuan(b.amount))+'</p><p>'+safe(b.basis)+'</p>'+detail+'<p>'+
    safe('已批准减免 '+yuan(b.waived)+' · 未收 '+yuan(b.unpaid))+'</p><p>'+safe('制单 '+b.makerName+' · '+stamp(b.created))+'</p>'+
    (b.reviewer?'<p>'+safe('复核 '+b.reviewName+' · '+stamp(b.reviewed)+' · '+b.review_note)+'</p>':'')+
    b.allocations.map(a=>'<p>'+safe('抵扣 '+yuan(a.amount)+' · '+a.ref+' · '+stamp(a.at))+'</p>').join('');
  const can=b.status==='待复核'&&b.maker!==ctx.employee&&ctx.canSupervise;
  serviceDialog('账单与抵扣凭据',summary,can?serviceSelect('decision','复核决定',selectOptions(['批准','退回']))+
    serviceField('proof','复核依据'):'',can?'确认复核':'',p=>post('/api/fee-review',{...p,bill:b.id}));
}
function accountBlock(c){
  const payments=c.funds.map(f=>[safe(f.ref)+(f.channel?'<br><small>'+safe(f.channel)+'</small>':''),safe(f.period_from+' 至 '+f.period_to),yuan(f.amount),yuan(f.available),ctx.canSupervise?'<button data-payment="'+f.id+'">更正归属与记录</button>':'—']);
  const bills=c.bills.map(b=>[safe(b.period),safe(b.status),b.status==='待核定'?'待核定':yuan(b.amount),safe(b.due),yuan(b.unpaid),yuan(b.overdue),
    '<button data-bill="'+b.id+'">'+(b.status==='待核定'&&b.maker===ctx.employee?'按合同核定':b.status==='待复核'&&b.maker!==ctx.employee&&ctx.canSupervise?'复核账单':'查看明细')+'</button>'+billTools(b)]);
  const receive=ctx.canSupervise?'<button data-receive="'+c.id+'">确认到账</button> ':'';
  return '<section class="unit" data-account="'+c.id+'"><div class="unit-title"><h3>'+safe(ctx.units[c.unit]+' · '+c.code)+'</h3>'+
    '<span>'+safe([c.template,c.mode,...(c.template==='标准计费'?[contractDiscount(c)]:[])].join(' / '))+'</span></div><p>未核销余额 '+yuan(c.balance)+' · 其中可抵下期 '+yuan(c.nextAvailable)+' · 未收 '+yuan(c.unpaid)+' · 其中逾期 '+yuan(c.overdue)+'</p>'+
    '<div class="actions">'+(c.template==='标准计费'?'<button data-contract-price="'+c.id+'">查看合同折后价</button>':'')+receive+(ctx.canSupervise?'<button data-history>收款更正记录</button>':'')+(ctx.canReview||ctx.canUpload||ctx.canSupervise?'<button data-draft="'+c.id+'">起草账单</button>':'')+'</div>'+
    (bills.length?serviceTable(['服务账期','状态','本期新增应收','付款截止日','未收','逾期','凭据'],bills):'<p class="muted">尚无账单。</p>')+
    (payments.length?'<div><h4>到账流水与归属更正 · '+payments.length+' 笔</h4>'+serviceTable(['流水','覆盖期间','实收','未用余额','归属'],payments)+'</div>':'')+'</section>';
}
async function showFeeStandard(initial=null){
  const catalog=await api('/api/fee-standard');
  if(location.hash!=='#billing')return;
  const unit=selectedUnit();
  const contracts=feeData.contracts.filter(c=>c.template==='标准计费'&&canBill(c)&&(!unit||c.unit===unit));
  const selected=initial?initial.id:(unit&&contracts.length===1?contracts[0].id:'');
  const options=[['','统一标准价'],...contracts.map(c=>[String(c.id),ctx.units[c.unit]+' · '+c.code+' · '+contractDiscount(c)])];
  const selector=contracts.length?'<label>选择标准合同查看折后价<select id="feePriceContract">'+choices(options,String(selected))+'</select></label>':'';
  serviceDialog('一方财务代理记账服务项目统一收费标准',selector+'<div id="feePriceTable"></div>','','');
  const render=id=>{
    const contract=contracts.find(c=>String(c.id)===String(id));
    $('feePriceTable').innerHTML=feeStandardTable(catalog,safe,contract);
  };
  render(selected);
  if(contracts.length)$('feePriceContract').onchange=e=>render(e.target.value);
}
function renderLedger(data){
  const accounts=data.contracts.filter(c=>canBill(c)&&(!selectedUnit()||selectedUnit()===c.unit));
  const sum=k=>accounts.reduce((n,c)=>n+c[k],0);
  function reminders(title,values,empty){
    return '<section class="ledger"><h2>'+title+'</h2>'+(values.length?values.map(s=>'<p>'+safe(s)+'</p>').join(''):'<p class="muted">'+empty+'</p>')+'</section>';
  }
  const renewal=accounts.filter(c=>c.renewal).map(c=>ctx.units[c.unit]+' · '+c.code+' · '+c.renewal);
  const upcoming=accounts.flatMap(c=>c.bills.filter(b=>b.upcoming).map(b=>ctx.units[c.unit]+' · '+c.code+' · 到期 '+b.due+' · 剩余 '+yuan(b.unpaid)));
  const overdue=accounts.flatMap(c=>c.bills.filter(b=>b.overdue).map(b=>ctx.units[c.unit]+' · '+c.code+' · '+b.period+' · 到期 '+b.due+' · 应催 '+yuan(b.overdue)));
  $('serviceBody').innerHTML='<div class="actions"><button id="openFeeStandard">查看统一收费标准</button></div><div class="metrics">'+metric('未抵扣到账余额',yuan(sum('balance')))+metric('已出账未收',yuan(sum('unpaid')))+
    metric('其中逾期应催',yuan(sum('overdue')))+'</div>'+reminders('续费跟进',renewal,'当前无续费提醒。')+
    reminders('缴费到期前 7 个自然日',upcoming,'当前没有即将到期的未清账单。')+reminders('逾期催缴',overdue,'当前无逾期账款。')+accounts.map(accountBlock).join('')+
    (!accounts.length?'<p class="empty">当前范围尚未登记共享收费合同。</p>':'');
  $('openFeeStandard').onclick=()=>showFeeStandard().catch(reportError);
  $('serviceBody').onclick=e=>{
    const button=e.target.closest('button'),block=button?.closest('[data-account]');
    if(!block)return;
    const c=accounts.find(x=>String(x.id)===block.dataset.account);
    if(button.hasAttribute('data-history'))historyList('收款',c.id).catch(reportError);
    if(button.dataset.payment)changeForm('收款',c.funds.find(f=>String(f.id)===button.dataset.payment),c).catch(reportError);
    if(button.dataset.receive)paymentForm(c);
    if(button.dataset.contractPrice)showFeeStandard(c).catch(reportError);
    if(button.dataset.draft)billForm(c);
    if(button.dataset.notice)paymentNotice(c,c.bills.find(b=>b.id===Number(button.dataset.notice)));
    if(button.dataset.adjust)adjustment(c,c.bills.find(b=>b.id===Number(button.dataset.adjust)));
    if(button.dataset.request)for(const bill of c.bills){const r=bill.requests.find(r=>r.id===Number(button.dataset.request));if(r)adjustment(c,bill,r)}
    if(button.dataset.bill)billDetail(c,c.bills.find(b=>String(b.id)===button.dataset.bill));
  };
}
let serviceSignature='', serviceScope='';
async function loadService(force=false){
  const seq=++serviceSeq, monthly=location.hash==='#monthly', period=$('servicePeriod').value;
  $('serviceTitle').textContent=monthly?'申报与交付':'服务收费台账';
  const section=location.hash;
  if(section==='#contracts')$('serviceTitle').textContent='客户与合同';
  if(section==='#approvals')$('serviceTitle').textContent='协同与审批';
  if(controlPages[section]){
    $('serviceTitle').textContent=controlPages[section];$('newContract').hidden=true;$('servicePeriodLabel').hidden=true;
    const legacy=$('legacyService');legacy.hidden=!ctx.demo||!!ctx.customerTrial||section==='#seals';legacy.href='/suite/suite.html'+section;legacy.textContent='查看单机演练记录';
    const scope=JSON.stringify([section,selectedUnit()]);
    if(scope!==serviceScope){serviceScope=scope;serviceSignature='';auditPage=1;$('serviceBody').replaceChildren()}
    const endpoints={'#logs':'/api/history?page='+auditPage+'&unit='+encodeURIComponent(selectedUnit()||''),'#policy':'/api/policy','#seals':'/api/seals'};
    const data=await api(endpoints[section]||'/api/control-board');if(seq!==serviceSeq||$('servicePane').hidden)return;
    const signature=JSON.stringify([scope,data]);$('serviceNotice').textContent='';
    if(force||signature!==serviceSignature){serviceSignature=signature;if(section==='#logs')renderAudit(data);else if(section==='#seals')renderSeals(data);else if(section==='#policy')renderPolicy(data);else renderControls(section,data)}
    return;
  }
  const scope=JSON.stringify([section,period,selectedUnit()]);
  if(scope!==serviceScope){
    serviceScope=scope;serviceSignature='';feeData=null;
    $('serviceBody').replaceChildren();$('serviceNotice').textContent='正在读取台账…';
  }
  $('newContract').hidden=monthly||section==='#approvals'||!(ctx.canReview||ctx.canUpload)||!feeData;
  $('servicePeriodLabel').hidden=!monthly;
  const legacy=$('legacyService');legacy.hidden=!ctx.demo||!!ctx.customerTrial||monthly;
  const older={'#contracts':['clients','查看原单机客户档案'],'#approvals':['office','查看原单机审批记录'],'#monthly':['months','打开单机月度演练'],'#billing':['fees','打开单机收费演练']}[section];
  if(older){legacy.href='/suite/suite.html#'+older[0];legacy.textContent=older[1]}
  const data=await api(monthly?'/api/month-service?period='+encodeURIComponent(period):'/api/fee-ledger');
  if(seq!==serviceSeq||$('servicePane').hidden)return;
  $('serviceNotice').textContent='';
  const signature=JSON.stringify([section,period,selectedUnit(),data]);
  if(!force&&serviceSignature===signature)return;
  serviceSignature=signature;
  if(monthly){
    const units=data.units.filter(u=>!selectedUnit()||u.id===selectedUnit());
    $('serviceBody').innerHTML=monthlyTable(units,period);
    attachMonthly($('serviceBody'),units,period);
  }else{feeData=data;
    if(['#contracts','#approvals'].includes(section))contractList(data,section==='#approvals');else renderLedger(data);
    $('newContract').hidden=section==='#approvals'||!(ctx.canReview||ctx.canUpload)}
}
$('newContract').onclick=contractForm;
$('servicePeriod').onchange=()=>loadService().catch(reportError);
$('refreshService').onclick=()=>loadService(true).catch(reportError);
