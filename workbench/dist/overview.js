'use strict';

function roleOverview(person) {
  const [assistant, lead, fieldWorker, quality, manager, cashier] = staff;
  const client = id => db.units.find(unit => unit.id === id);
  const mine = record => record.owner === person || record.owner?.split(/[（(]/)[0] === person.split(' · ')[0];
  const entry = (record, title, action, detail='', due='') => ({
    id:record.id, title, action, detail:[client(record.unit)?.name, detail].filter(Boolean).join(' · '), due
  });
  const group = (title, items, hint, total) => ({title, items, hint, total});
  const openJobs = enterpriseRows('jobs').filter(job=>!job.service&&job.stage<4 && job.decision!=='不承接');
  const jobItems = jobs => jobs.map(job=>entry(job,job.name,'jobstep',job.wechatInvoice?.status||(job.decision==='待补充约定'?job.decision:jobsFlow[job.stage]),job.due));
  const ownJobs = openJobs.filter(mine);
  const monthly = months => months.map(month=>entry(month,month.period+' · '+monthFlow[month.stage],'monthstep',month.reviewer?'待二级复核':monthFlow[month.stage],month.stage===5?month.follow:month.deadline));
  const riskItems = risks => risks.map(risk=>entry(risk,risk.kind+' · '+risk.status,'review',risk.why));
  const frontRisks = enterpriseRows('risks').filter(risk=>mine(risk)&&['待核对','待补件','待整改'].includes(risk.status));
  const services = enterpriseRows('units').filter(unit=>unit.stage===4);
  const unitItems = units => units.map(unit=>entry(unit,unit.name,'clientstep',[unit.team,unit.group].filter(Boolean).join(' · ')));
  const reviews = enterpriseRows('months').filter(month=>month.stage===2 && month.owner!==person && month.reviewer!==person);
  const ownMonths = enterpriseRows('months').filter(month=>mine(month)&&month.stage!==2&&month.stage<6);
  const eligibleRisks = enterpriseRows('risks').filter(risk=>risk.status==='待独立复核'&&risk.handler!==person);
  const signedReports = enterpriseRows('risks').filter(risk=>risk.status==='已确认'&&risk.approver===person);
  const policies = enterpriseRows('policy').filter(policy=>policy.status==='待审核'&&policy.author!==person).map(policy=>entry(policy,policy.name,'polstep',policy.no,policy.start));
  let title, subtitle, groups, tasks, sideTitle, sideItems, shortcut;

  if(person===manager) {
    title='总经理 · 经营与审批'; subtitle=filter?'查看本企业待批事项、交付进度和逾期应收。':'查看全部企业的待批事项、交付进度和逾期应收。';
    const contracts=enterpriseRows('units').filter(unit=>unit.stage===1).map(unit=>entry(unit,unit.name,'clientstep','合同待审批'));
    const approvals=enterpriseRows('office').filter(item=>item.status==='待审批'&&item.actor!==person).map(item=>entry(item,item.type,'offstep','申请人：'+item.actor));
    const fees=enterpriseRows('fees').filter(fee=>unpaid(fee)>0&&days(fee.due)>0);
    const collection=fees.map(fee=>entry(fee,fee.period+' · '+money(unpaid(fee)),'collection','逾期 '+days(fee.due)+' 天',fee.due));
    const major=monthly(reviews.filter(month=>month.major==='是'&&month.reviewer));
    groups=[group('合同待批',contracts,'待审合同'),group('事项待批',approvals,'含减免、缓交与请假'),group('重大项目二审',major,'已有一级复核'),group('逾期应收',collection,'未结服务费',money(fees.reduce((sum,fee)=>sum+unpaid(fee),0)))];
    tasks=[...contracts,...approvals,...major];sideTitle='经营跟进 · 逾期应收';sideItems=collection;shortcut=[filter?'查看本企业收费':'查看公司收费','nav','fees'];
  } else if(person===cashier) {
    title='出纳 · 收款与退款';subtitle='按批准的退款单核对银行或商户回单。';
    const refunds=enterpriseRows('office').filter(o=>o.fund&&['已批待退','部分已退','退款失败待处理'].includes(o.status))
      .map(o=>entry(o,'办理退款 · '+money(o.pending),'offstep',o.status));
    groups=[group('待办理退款',refunds,'含部分已退及失败待处理')];tasks=[...refunds];
    sideTitle='最近退款记录';sideItems=enterpriseRows('office').filter(o=>o.fund&&o.status==='已退款').map(o=>entry(o,o.type,'offstep',money(o.amount)));
    shortcut=['查看服务收费','nav','fees'];
  } else if(person===fieldWorker) {
    title='外勤会计 · 现场办理';subtitle='只看派给我的在办事项，按期限安排材料、跑办和签收。';
    const material=jobItems(ownJobs.filter(job=>job.stage<=1)),travel=jobItems(ownJobs.filter(job=>job.stage===2)),receive=jobItems(ownJobs.filter(job=>job.stage===3));
    const overdue=jobItems(ownJobs.filter(job=>job.due&&days(job.due)>0));
    groups=[group('受理与备料',material,'核验清单和受理资料'),group('现场办理',travel,'记录受理与进展'),group('待交付签收',receive,'登记收件信息与归档'),group('已逾期工单',overdue,'与前面阶段可能重合')];
    tasks=jobItems(ownJobs);sideTitle='我的外勤记录';sideItems=enterpriseRows('office').filter(item=>item.actor===person&&item.type.includes('外勤')).map(item=>entry(item,item.type,'offstep',item.status+' · '+item.reason));shortcut=['登记外勤事项','office',''];
  } else if(person===quality) {
    title='质控会计 · 独立复核';subtitle='核对证据、复核重大项目；本人经办的风险和已做过的同项目复核不重复派给自己。';
    const monthlyReviews=monthly(reviews.filter(month=>month.major==='是'||client(month.unit)?.lead===person||client(month.unit)?.lead===month.owner));
    groups=[group('待独立复核',riskItems(eligibleRisks),'经办人已提交'),group('待审月度项目',monthlyReviews,'重大项目或需独立审核'),group('待出具结果',riskItems(signedReports),'本人已复核确认'),group('待核政策',policies,'核对原文和适用范围')];
    tasks=groups.flatMap(item=>item.items);sideTitle='我的复核记录';sideItems=enterpriseRows('risks').filter(r=>r.approver===person).map(r=>entry(r,r.kind,'review',r.status));shortcut=['查看风险台账','nav','risks'];
  } else if(person===lead) {
    title='主办会计 · 小组交付';subtitle='查看负责单位的账务审核、组内逾期事项，以及轮到我的风险复核。';
    const team=services.filter(u=>u.lead===person), within=x=>team.some(u=>u.id===x.unit);
    const audit=monthly(reviews.filter(within)), escalation=riskItems(eligibleRisks.filter(within)), late=jobItems(openJobs.filter(job=>within(job)&&job.due&&days(job.due)>0));
    groups=[group('待审账务',audit,'本人负责单位'),group('组内风险待审',escalation,'排除本人经办'),group('组内逾期工单',late,'需跟进负责人'),group('负责服务单位',unitItems(team),'当前主办归属')];
    tasks=[...audit,...escalation,...riskItems(signedReports),...monthly(ownMonths),...jobItems(ownJobs),...riskItems(frontRisks),...late];
    sideTitle='我负责的服务单位';sideItems=unitItems(team);shortcut=['登记业务需求','job',''];
  } else {
    title='辅助会计 · 日常经办';subtitle='处理服务单位的资料交接、本人账务和风险补证。';
    const docs=enterpriseRows('docs').filter(doc=>['待认领','待核验','双方交接确认','待补件'].includes(doc.status)&&(doc.unit?client(doc.unit)?.aux===person:doc.status==='待认领')).map(doc=>entry(doc,doc.name,'docstep',doc.unit?doc.status:'共享待认领收件箱'));
    groups=[group('资料待处理',docs,'含共享待认领件'),group('我的月度服务',monthly(ownMonths),'仅当前经办阶段'),group('风险核对与补件',riskItems(frontRisks),'按风险负责人'),group('我的业务工单',jobItems(ownJobs),'未完成事项')];
    tasks=groups.flatMap(item=>item.items);sideTitle='我负责的资料交接单位';sideItems=unitItems(services.filter(u=>u.aux===person));shortcut=['登记企微群来件','groupdoc',''];
  }
  if ([lead,quality,manager].includes(person)) {
    const eligible = item => item.maker!==person && (person!==lead || client(item.unit)?.lead===person);
    const waiting = [
      ...enterpriseRows('feeDrafts').filter(d=>d.status==='待复核'&&eligible(d)).map(d=>entry(d,'审核服务费 · '+money(d.amount),'auditFee',d.contract,d.due)),
      ...enterpriseRows('reports').filter(d=>d.status==='正文待复核'&&eligible(d)).map(d=>entry(d,'审核正文 · '+d.type,'report','第 '+d.version+' 版'))
    ];
    if(waiting.length){groups.push(group('账单与文书待审',waiting,'等待独立复核'));tasks.push(...waiting)}
  }
  const supplements=openJobs.filter(job=>job.wechatInvoice?.supplement?.status==='待补')
    .filter(job=>job.wechatInvoice.supplement.owner===person)
    .map(job=>entry(job,'补交易合同 · '+job.wechatInvoice.buyer,'jobstep',job.wechatInvoice.chat,job.wechatInvoice.supplement.due));
  if(supplements.length){groups.push(group('合同待补',supplements,'关联原开票工单'));tasks.unshift(...supplements)}

  const months=enterpriseRows('months'), deliveries=[], filings=[];
  for(const m of months){
    const unit=client(m.unit);
    const reports=enterpriseRows('reports').filter(r=>r.source===m.id);
    const cost=reports.find(r=>r.type==='征期成本报告');
    const explanation=reports.find(r=>r.type==='财税说明');
    const compileCost=unit?.lead===person||(!unit?.lead&&mine(m));
    if(!cost&&compileCost&&days(m.deadline)>0&&m.stage>=3){
      deliveries.push(entry(m,'编制征期成本报告','costreport',m.period+' · 征期已结束，可编制'));
    }
    if(!explanation&&m.filed&&m.follow&&mine(m))
      deliveries.push(entry(m,'起草财税情况说明','followup',m.period+' · 实际申报 '+m.filed,m.follow));
    for(const doc of [cost,explanation].filter(Boolean)){
      if((doc.status==='退回改稿'||doc.status==='已生成')&&doc.maker===person)
        deliveries.push(entry(doc,(doc.status==='退回改稿'?'修订':'企微交付')+doc.type,'report',m.period,doc.type==='财税说明'?m.follow:''));
    }
    for(const tax of m.taxItems||[]){
      const overdue=days(tax.due)>0&&!tax.filed;
      if(mine(m)||unit?.lead===person&&overdue){
        if(!tax.filed&&days(tax.due)>=-7){
          const item=entry(m,'待申报 · '+tax.name,'taxDetails',m.period+(m.stage<3?' · 待账务审核':''),tax.due);
          item.taskKey='tax-'+tax.id;filings.push(item);
        }else if(tax.filed&&(!tax.pay||tax.pay==='已申报待缴')&&mine(m)){
          const item=entry(m,'核对缴款 · '+tax.name,'taxDetails',m.period);item.taskKey='pay-'+tax.id;filings.push(item);
        }
      }
    }
    if(person===manager && m.stage<6 && m.follow && days(m.follow)>0 && !['已交付','客户已确认'].includes(explanation?.status)){
      deliveries.push(entry(explanation||m,'逾期财税说明 · '+m.period,explanation?'report':'monthstep',m.owner,m.follow));
    }
  }
  if(deliveries.length){groups.push(group('报告与交付',deliveries,'按单位、报告分别跟进'));tasks.push(...deliveries)}
  if(filings.length){groups.push(group('申报与缴款跟进',filings,'按税种单独核对'));tasks.push(...filings)}
  if(person===manager){
    const lateInvoices=jobItems(openJobs.filter(j=>j.wechatInvoice&&days(j.due)>0));
    if(lateInvoices.length){groups.push(group('逾期开票委托',lateInvoices,'已过约定反馈日期'));tasks.push(...lateInvoices)}
  }
  const expanded=enterpriseRows('jobs').filter(j=>j.service&&j.stage<4);
  const myServices=expanded.filter(j=>serviceAssignee(j)===person)
    .map(j=>entry(j,j.type+' · '+serviceStatus(j),'jobstep',j.period,j.due));
  if(myServices.length){groups.push(group('专项服务待办',myServices,'当前轮到本人办理'));tasks.push(...myServices)}
  if(person===manager){
    const late=expanded.filter(j=>days(j.due)>0&&serviceAssignee(j)!==person)
      .map(j=>entry(j,j.type+' · '+serviceStatus(j),'jobstep',serviceAssignee(j),j.due));
    if(late.length){groups.push(group('专项服务逾期',late,'按当前经办人跟进'));tasks.push(...late)}
  }
  const unique=Array.from(new Map(tasks.map(task=>[task.taskKey||task.action+':'+task.id,task])).values());
  unique.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
  return {title,subtitle,groups,tasks:unique,sideTitle,sideItems,shortcut};
}
function overviewRows(items,empty) {
  return items.length?items.map(item=>row('<b>'+E(item.title)+'</b><br>'+fmt([item.detail,item.due?(days(item.due)>0?'逾期 '+days(item.due)+' 天 · ':days(item.due)===0?'今天到期 · ':'期限 ')+item.due:''].filter(Boolean).join(' · ')),btn('查看',item.action,item.id))).join(''):'<p class="empty">'+E(empty)+'</p>';
}
cmd.overviewGroup=index=>{
  const bucket=roleOverview(actor).groups[Number(index)];
  if(bucket)dialog(bucket.title,note(actor+' · '+bucket.hint)+overviewRows(bucket.items,'当前没有符合条件的记录。'));
};
views.home=()=>{
  const model=roleOverview(actor);
  return '<div class="hero"><div><div class="kicker">岗位工作台　/　'+E(day())+'</div><b>'+E(model.title)+'</b><p>'+E(model.subtitle)+'</p></div>'+btn(...model.shortcut,true)+'</div><div class="metrics">'+model.groups.map((group,index)=>'<button class="metric" data-cmd="overviewGroup" data-id="'+index+'">'+E(group.title)+'<strong>'+E(group.total??group.items.length)+'</strong><small>'+E(group.hint)+'</small></button>').join('')+'</div><div class="split">'+panel('我的待办 · '+model.tasks.length,overviewRows(model.tasks,'目前没有轮到本岗位办理的事项。'))+panel(model.sideTitle,overviewRows(model.sideItems,'当前没有相关记录。'))+'</div>';
};

