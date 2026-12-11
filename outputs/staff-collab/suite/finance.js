'use strict';
const rateKey=p=>p.unit+'|'+p.code;
const periodIndex=p=>Number(p.slice(0,4))*12+Number(p.slice(5,7));
function lastDay(p){return new Date(Date.UTC(+p.slice(0,4),+p.slice(5,7),0)).getUTCDate()}
function eligibleFunds(r,f){return r.unit===f.unit&&!!r.contract&&r.contract===f.contract&&!!r.from&&!!r.to&&r.from<=f.period&&r.to>=f.period&&r.left>0}
function fillContract(v){let [unit,code]=v.profile.split('|');return {unit,code}}
const profileSelect=()=>sel('profile','服务单位 / 合同',enterpriseRows('rates').map(p=>[rateKey(p),un(p.unit)+' · '+p.code]));
cmd.rate=()=>dialog('登记合同计费口径',U()+F('code','合同编号（同一单位可登记多份）')+F('start','起算日','date','',day())+F('tiers','收费档：最低开票金额=年费（元），每行一档','textarea')+sel('settlement','结算方式',['按期后付','包年或包季预付','预存余额抵扣'])+sel('basis','用于选档的开票额口径',['当月','本年度累计','合同累计'])+sel('retro','跨档处理',['仅当期适用','追溯重算累计服务期'])+sel('partial','首末月口径',['实际服务日占月天数','按整月'])+F('noticeDays','缴费到期前提醒（工作日，按合同填写）','number?')+F('channel','约定收款账户及渠道','text?')+amt('discount','合同折扣（0到1）',1)+amt('forecast','下一期预计收费（元，余额提醒依据）',300),'保存合同规则',v=>{need(!v.noticeDays||Number.isInteger(+v.noticeDays)&&+v.noticeDays>=0&&+v.noticeDays<=365,'缴费提醒提前天数须为 0–365 的整数');let tiers=v.tiers.split(/\n/).filter(Boolean).map(l=>l.trim().split('='));need(tiers.length&&tiers.every(t=>t.length===2&&t.every(x=>/^\d+(\.\d{1,2})?$/.test(x.trim()))),'请按 0=3600 格式输入');tiers=tiers.map(([t,a])=>[cents(t),cents(a)]).sort((a,b)=>a[0]-b[0]);need(tiers[0][0]===0&&new Set(tiers.map(t=>t[0])).size===tiers.length&&tiers.every(t=>t[1]>0)&&+v.discount>0&&+v.discount<=1&&!v.code.includes('|'),'费率起点、重复档位、合同号或折扣有误');act('维护收费合同 '+v.code,v.unit,s=>{s.rates??=[];let p=s.rates.find(x=>x.unit===v.unit&&x.code===v.code);let next={...v,tiers,forecast:cents(v.forecast),discount:+v.discount,version:(p?.version||0)+1};if(p)Object.assign(p,next);else s.rates.push(next)})});
function quote(s,request){let p=(s.rates||[]).find(x=>rateKey(x)===request.profile);need(p,'请先登记合同费率');let same=s.fees.filter(f=>f.unit===p.unit&&f.contract===p.code),first=p.start.slice(0,7),end=request.end,month=end.slice(0,7);need(end>=p.start,'账期早于合同起算日');need(!same.some(f=>f.period>=month),'本期或以后期间已出账，不可重复或倒序出账');
let band=[...p.tiers].reverse().find(([cut])=>request.sales>=cut),last=lastDay(month),part=(a,b)=>p.partial==='按整月'?1:b/a;
let current=part(last,+end.slice(8)-(first===month?+p.start.slice(8)-1:0));
let span=periodIndex(month)-periodIndex(first)+current-(month!==first&&p.partial!=='按整月'?(+p.start.slice(8)-1)/lastDay(first):0);
let cumulative=Math.round(band[1]*p.discount*span/12),before=same.reduce((n,f)=>n+f.amount,0),amount=p.retro==='追溯重算累计服务期'?cumulative-before:Math.round(band[1]*p.discount*current/12);
need(amount>0,'本次没有正数应收；负差额需核实后走退费或调整流程');return {unit:p.unit,contract:p.code,period:month,amount,paid:0,due:request.due,memo:request.proof,rule:p.version,basis:p.basis,rate:band[1],discount:p.discount,retro:p.retro,partial:p.partial,sales:request.sales,serviceSpan:span,previous:before,cumulative,noticeDays:p.noticeDays,channel:p.channel}}
cmd.fee=()=>{if(!enterpriseRows('rates').length)return cmd.rate();dialog('起草服务费账单',profileSelect()+F('end','本次计费服务截至日','date','',day())+amt('sales','按合同统计口径的实际开票金额（元）')+F('due','付款截止日','date','',day(7))+F('proof','开票额的数据来源及计费依据'),'计算并送独立复核',v=>{let input={...v,sales:cents(v.sales)},q=quote(db,input);need(!(db.feeDrafts||[]).some(d=>d.status==='待复核'&&d.unit===q.unit&&d.contract===q.contract&&d.period===q.period),'已有待审草稿');act('提交账单复核 '+q.contract+' '+money(q.amount),q.unit,s=>(s.feeDrafts??=[]).unshift({...q,id:uid(),input,maker:actor,status:'待复核'}))})};
function postAllocation(s,f,r,amount){r.left-=amount;f.paid+=amount;(r.allocations??=[]).push({fee:f.id,amount,at:now()});(f.trail??=[]).push(r.ref+' 核销 '+money(amount))}
cmd.auditFee=id=>{let d=find('feeDrafts',id);dialog('复核账单 · '+d.contract,note(un(d.unit)+' / '+d.period+' / 本次新增 '+money(d.amount))+'<p>口径：'+E(d.basis)+'；开票额 '+money(d.sales)+'；年费 '+money(d.rate)+'；折扣 '+d.discount+'；服务月数 '+d.serviceSpan.toFixed(3)+'；以前已出账 '+money(d.previous)+'。'+E(d.retro)+'。</p>'+sel('result','复核决定',['批准出账','退回'])+F('reason','复核依据'),'确认',v=>{need(d.status==='待复核'&&actor!==d.maker&&[staff[1],staff[3],staff[4]].includes(actor),'须由不同的主办、质控或总经理复核');act(v.result+'：'+v.reason,d.unit,s=>{let draft=s.feeDrafts.find(x=>x.id===id);if(v.result==='批准出账'){let q=quote(s,d.input);need(q.rule===d.rule&&q.amount===d.amount,'规则或金额已变化，请退回重算');let f={...q,id:uid(),reviewer:actor};s.fees.unshift(f);for(let r of s.receipts.filter(x=>eligibleFunds(x,f))){let used=Math.min(r.left,unpaid(f));if(used)postAllocation(s,f,r,used)}if(unpaid(f)>0)createFeeNotice(s,f,f.channel||'请按已签服务合同约定的收款方式办理。')}draft.status=v.result;draft.review=actor+'：'+v.reason})})};
cmd.receipt=()=>dialog('登记到账与预付范围',sel('unit','归属单位',[['','合并款（先登记，后分配）'],...units()]).replace(' required','')+F('payer','付款方')+F('ref','唯一流水凭据')+amt('amount','到账金额（元）')+sel('kind','用途',['代理费到账','预存服务费','包期预付'])+F('contract','指定合同编号（合并款可空）','text?')+F('from','覆盖起始月','month','',period)+F('to','覆盖结束月','month','',period)+F('end','包期服务结束日','date?'),'保存到账',v=>{need(v.from<=v.to&&cents(v.amount)>0&&!db.receipts.some(r=>r.ref===v.ref),'覆盖期间、金额或流水重复');if(v.unit)need((db.rates||[]).some(p=>p.unit===v.unit&&p.code===v.contract)||find('units',v.unit)?.contract===v.contract,'合同不属于该单位');if(v.kind==='包期预付')need(v.end&&v.end.slice(0,7)===v.to,'包期结束日须落在覆盖结束月');act('登记已确认到账 '+v.ref,v.unit,s=>s.receipts.unshift({...v,id:uid(),amount:cents(v.amount),left:cents(v.amount)}))});
cmd.bindFund=id=>{let r=find('receipts',id);need((db.rates||[]).length&&r.left>0,'先登记合同规则，并确保款项仍有余额');dialog('确认余额归属',note(r.ref+' 可分配 '+money(r.left))+profileSelect()+amt('amount','分配金额（元）',r.left/100)+F('from','起始月','month','',period)+F('to','结束月','month','',r.end?.slice(0,7)||period)+F('proof','合同 / 合并款分摊依据'),'登记分配',v=>{let {unit,code}=fillContract(v),a=cents(v.amount);need((!r.unit||r.unit===unit)&&(!r.contract||r.contract===code)&&a>0&&a<=r.left&&v.from<=v.to&&(!r.from||v.from>=r.from)&&(!r.to||v.to<=r.to)&&(!r.end||v.to<=r.end.slice(0,7)),'请核对单位、合同、原款覆盖期间和剩余金额');act('绑定到账：'+r.ref+' → '+code+' '+v.proof,unit,s=>{let orig=s.receipts.find(x=>x.id===id);orig.left-=a;s.receipts.unshift({...r,reservedRefund:0,refunded:0,id:uid(),parent:r.id,unit,contract:code,from:v.from,to:v.to,amount:a,left:a,allocations:[],ref:r.ref+' / 分配 '+uid().slice(0,6)})})})};
cmd.allocate=id=>{let f=find('fees',id),funds=db.receipts.filter(r=>eligibleFunds(r,f));need(funds.length&&unpaid(f)>0,'无同单位、同合同且覆盖本账期的余额。合并款及旧款先确认归属。');dialog('按合同核销',note(f.contract+' / '+f.period+' 待付 '+money(unpaid(f)))+sel('rid','符合条件的到账',funds.map(r=>[r.id,r.ref+' '+money(r.left)]))+amt('amount','核销金额（元）',Math.min(unpaid(f),funds[0].left)/100)+F('proof','核销依据'),'确认核销',v=>{let r=find('receipts',v.rid),a=cents(v.amount);need(a>0&&a<=r.left&&a<=unpaid(f)&&eligibleFunds(r,f),'余额或覆盖范围不符');act('核销 '+r.ref+' '+v.proof,f.unit,s=>postAllocation(s,s.fees.find(x=>x.id===id),s.receipts.find(x=>x.id===r.id),a))})};
cmd.refund=id=>{let r=find('receipts',id);dialog('未用余额退费申请',note('仅退尚未核销余额，已核销账款另行调整。')+amt('amount','拟退款（元）')+F('reason','实际付款依据与退费原因'),'提交审批',v=>{let a=cents(v.amount);need(a>0&&a<=r.left,'超过未用余额');act('申请退款 '+r.ref,r.unit,s=>s.office.unshift({id:uid(),type:'退还未用余额',fund:r.id,unit:r.unit,amount:a,reason:v.reason,actor,status:'待审批'}))})};
const oldOffice=cmd.offstep;
cmd.offstep=id=>{
 const app=find('office',id);
 if(!app.fund)return oldOffice(id);
 const fund=find('receipts',app.fund);
 const info=note(un(app.unit)+' · '+fund.ref+' · 申请 '+money(app.amount)+' · '+app.status)+hist(app.trail);
 if(app.status==='待审批'){
   return dialog('退款审批',info+sel('decision','决定',[['','请选择'],'批准待退','退回'])+F('proof','审批意见'),'保存审批',v=>{
     supervisor();need(actor!==app.actor,'不能审批本人申请');
     act('退款审批 · '+v.decision,app.unit,s=>{
       const r=s.receipts.find(x=>x.id===app.fund),o=s.office.find(x=>x.id===id);
       need(o.status==='待审批','该申请已处理');
       if(v.decision==='批准待退'){
         need(r.left>=o.amount,'可退余额不足，请重新核对');
         r.left-=o.amount;r.reservedRefund=(r.reservedRefund||0)+o.amount;o.pending=o.amount;
       }
       o.status=v.decision==='批准待退'?'已批待退':'退回';o.approver=actor;o.proof=v.proof;
       (o.trail??=[]).push(now()+' '+actor+' · '+o.status+' · '+v.proof);
     });
   });
 }
 if(['已批待退','部分已退','退款失败待处理'].includes(app.status)){
   return dialog('登记退款结果',info+note('待退 '+money(app.pending))+
     sel('result','实际结果',[['','请选择'],'实际已退款','退款失败'])+amt('amount','本次实退金额（元）',app.pending/100)+
     F('date','实际办理日期','date','',day())+F('proof','银行／商户流水号或失败原因'),'登记结果',v=>{
       need([staff[1],staff[5]].includes(actor),'请由主管会计登记经总经理批准的实际退款');
       need(v.date<=day(),'办理日期不能在未来');
       act('登记退款 · '+v.result,app.unit,s=>{
         const r=s.receipts.find(x=>x.id===app.fund),o=s.office.find(x=>x.id===id),a=cents(v.amount);
         if(v.result==='实际已退款'){
           need(a>0&&a<=o.pending,'本次金额超过待退余额或为零');
           need(!s.office.some(x=>x.refundPayments?.some(y=>y.ref===v.proof)),'该退款流水已经登记');
           (o.refundPayments??=[]).push({amount:a,date:v.date,ref:v.proof,actor});
           r.reservedRefund-=a;r.refunded=(r.refunded||0)+a;o.pending-=a;o.status=o.pending?'部分已退':'已退款';
         }else{o.status='退款失败待处理'}
         (o.trail??=[]).push(v.date+' '+actor+' · '+o.status+' · '+v.proof);
       });
   });
 }
 return dialog('退款记录',info+note(app.proof||app.reason));
};
const billingScreen=views.fees;
views.fees=()=>{let next=new Date();next.setDate(1);next.setMonth(next.getMonth()+1);let np=next.getFullYear()+'-'+pad(next.getMonth()+1);
let rates=(db.rates||[]).filter(p=>(!filter||p.unit===filter)&&(p.settlement==='预存余额抵扣'||db.receipts.some(r=>r.kind==='预存服务费'&&r.unit===p.unit&&r.contract===p.code)));
return moreTools(btn('2027 版合同计费依据','contractTerms'),btn('合同费率与档位','rate'))+panel('待独立复核的账单',(db.feeDrafts||[]).filter(d=>d.status==='待复核'&&(!filter||d.unit===filter)).map(d=>row(E(un(d.unit)+' · '+d.contract+' · '+d.period),money(d.amount)+' '+btn('复核','auditFee',d.id))).join('')||'没有待审账单。')+panel('下一期余额预测 · '+np,rates.map(p=>{let avail=db.receipts.filter(r=>eligibleFunds(r,{unit:p.unit,contract:p.code,period:np})).reduce((a,r)=>a+r.left,0);return row(E(un(p.unit)+' · '+p.code)+'<br>'+fmt(p.basis+'选档 / '+p.retro),!p.forecast?'未配置预计费用':avail<p.forecast?tag('预计差 '+money(p.forecast-avail)+' · 续费跟进，非欠费','warn'):tag('余额预计充足'))}).join('')||'预存余额合同在此按下一期预计费用提示续费。')+billingScreen()+panel('余额用途与退款',getRows('receipts').filter(r=>r.left>0).map(r=>row(E(r.ref)+'<br>'+fmt([r.contract||'待绑定合同',r.from||'—',r.to||'—'].join(' / ')),(!r.contract||!r.from?btn('绑定或分摊','bindFund',r.id):'')+btn('申请退款','refund',r.id))).join('')||'没有可用余额。')};

