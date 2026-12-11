const initialJob=cmd.job;
cmd.job=()=>{
 initialJob();
 $('fields').insertAdjacentHTML('afterbegin',note('工商工单跟踪受理、办理和签收。选择开票协助后登记受托单位及开票要求。'));
 const fields=$('form').elements;
 fields.type.onchange=()=>{
   const kind=serviceKindByName(fields.type.value);
   if(kind)return cmd.newService(kind+'|'+fields.unit.value);
   if(fields.type.value==='开票协助')newWechatInvoice(null,fields.unit.value,fields.name.value);
 };
};
const oldMonthStep=cmd.monthstep;cmd.monthstep=id=>{let m=find('months',id);oldMonthStep(id);if(m.stage===3){$('fields').insertAdjacentHTML('beforeend',sel('proofDoc','关联申报截图 / 回执文件',[['','暂未上传'],...db.docs.filter(d=>d.unit===m.unit&&d.period===m.period&&!d.origin).map(d=>[d.id,d.name])]).replace(' required',''));let prior=callback;callback=v=>{if(v.proofDoc)v.proof+='；关联资料 '+find('docs',v.proofDoc).name+' ['+v.proofDoc+']';return prior(v)}}if(m.stage===4)$('fields').insertAdjacentHTML('afterbegin',note('已申报待缴会留在本节点，以便继续核对到账。回访以实际申报日期为准，可从月度列表单独办理。'))};
let monthsView=views.months;views.months=()=>monthsView()+panel('申报完成后的回访待办',getRows('months').filter(x=>x.filed&&!x.followed&&x.stage<6).map(m=>row(E(un(m.unit))+' · '+E(m.period)+'<br>'+fmt('回访目标日 '+m.follow+'（按周一至五试算，节假日请人工核定）'),btn('办理客户回访','followup',m.id))).join('')||'暂无待回访');
cmd.followup=id=>{let m=find('months',id);dialog('登记财税回访',note('本步记录回访并起草说明。正文经独立复核后，再登记交付。')+F('report','财税情况、已复核的风险及建议','textarea')+F('feedback','已收到的客户反馈（可在交付后补记）','text?')+F('target','客户接收人及渠道'),'保存回访并送审说明',v=>act('单户回访：'+v.target,m.unit,s=>{let x=s.months.find(a=>a.id===id);x.followed=true;x.feedback=v.feedback;(x.trail??=[]).push(now()+' '+actor+' 向 '+v.target+' 回访：'+v.report+'；反馈：'+v.feedback);createReport(s,'财税说明',m.unit,v.report+'\n反馈：'+v.feedback+'\n接收人：'+v.target,id);}))};
let allFlows=views.flows;views.flows=()=>'<div class="tools">'+btn('登记行业补充资料','industry')+btn('工资与社保人数核对','payroll')+'</div>'+allFlows()+panel('业务备查',getRows('jobs').filter(j=>['开票协助','行业佐证','社保核对'].includes(j.type)).map(j=>row(E(j.name)+' · '+E(un(j.unit)),btn('查看','jobstep',j.id))).join('')||'暂无专项记录');
cmd.industry=()=>dialog('行业履约与成本备查',U()+sel('kind','业务类型',['商贸：库存收发及换算','制造：物料 / 包装领用','建筑：决算与质保金','服务：成果及验收','其他'])+F('name','项目 / 交易 / 批次')+F('detail','数量与单位、成本计价口径或质保金及退还节点','textarea')+F('evidence','入出库单 / 决算 / 验收等佐证编号')+F('due','下次核对日期','date','',day(7)),'建立备查记录',v=>act(v.kind+' · '+v.name,v.unit,s=>s.jobs.unshift({id:uid(),unit:v.unit,name:v.name,type:'行业佐证',owner:staff[1],due:v.due,stage:1,trail:[now()+' '+actor+' · '+v.kind+'：'+v.detail+'；依据：'+v.evidence]})));
cmd.payroll=()=>dialog('工资与社保名单核对',U()+F('period','所属月份','month','',period)+amt('wage','工资人数')+amt('insured','社保人数')+F('proof','两份名单来源 / 核对依据'),'检查差异',v=>{need(Number.isInteger(+v.wage)&&Number.isInteger(+v.insured),'人数须为整数');act('对照工资与社保人数 '+v.wage+' / '+v.insured,v.unit,s=>{let j={id:uid(),unit:v.unit,period:v.period,name:v.period+' 工资与社保名单核对',type:'社保核对',owner:staff[1],due:day(3),stage:1,rosterPending:true,trail:[v.proof+'；工资 '+v.wage+' 人，社保 '+v.insured+' 人。人数相同也不等于名单一致。']};s.jobs.unshift(j);if(+v.wage!==+v.insured)s.risks.unshift({id:uid(),key:j.id,kind:'财务',source:j.id,unit:v.unit,why:j.trail[0],owner:staff[0],impact:v.period,status:'待核对',ver:'人员比对 1.0',active:true,trail:[],manual:true})})});
let scanMore=scan;scan=function(s){scanMore(s);s.risks.filter(r=>r.manual).forEach(r=>r.active=r.status!=='已关闭')};
const priorClient=cmd.clientstep;cmd.clientstep=id=>{priorClient(id);let u=find('units',id);if(u.stage===4){
   const related=db.jobs.filter(j=>j.unit===id&&j.service);
   $('fields').insertAdjacentHTML('beforeend',btn('服务涵盖与交接','reassign',id)+serviceTiles(id)+related.map(j=>row(E(j.name),tag(serviceStatus(j))+' '+btn('打开工单','jobstep',j.id))).join(''));
 }};
cmd.reassign=id=>{let u=find('units',id);dialog('服务小组与工作交接',note('变更只影响当前未完成事项。历史办理记录保留原岗位。')+sel('owner','原经办人',staff)+sel('target','接管人',staff)+F('proof','交接清单 / 未了事项','textarea'),'确认交接',v=>{need([staff[1],staff[3],staff[4]].includes(actor)&&v.owner!==v.target&&actor!==v.owner&&actor!==v.target,'须由独立主管监交，原经办人与接管人不能相同');act('交接 '+v.owner+' → '+v.target+'：'+v.proof,id,s=>{for(let k of ['jobs','months','risks'])for(let x of s[k])if(x.unit===id&&x.owner===v.owner&&(k==='jobs'?x.stage<4:k==='months'?x.stage<6:!['已关闭','已报告'].includes(x.status)))x.owner=v.target;let client=s.units.find(x=>x.id===id);for(let k of ['lead','aux','field'])if(client[k]===v.owner)client[k]=v.target})})};
let riskScreen=views.risks;views.risks=()=>riskScreen()+panel('系统生成的欠费升级草稿',getRows('reports').filter(r=>r.type==='欠费预警草稿'&&r.status==='待审核').map(r=>row(un(r.unit)+' · '+fmt(r.time),btn('审核草稿','review',r.source))).join('')||'当前没有待审核草稿');
let feeScreen=views.fees;views.fees=()=>feeScreen()+panel('催收跟进',getRows('fees').filter(f=>unpaid(f)>0&&days(f.due)>0).map(f=>row(E(un(f.unit))+' · '+money(unpaid(f)),btn('跟进 / 申请停服','collection',f.id))).join('')||'暂无逾期账单');
cmd.collection=id=>{let f=find('fees',id);dialog('催收处理',note('停服先核验合同和客户通知，不会因逾期自动停止服务。')+hist(f.collection)+sel('op','跟进类型',['登记催缴','申请停服复核'])+F('proof','联系方式、客户反馈及合同依据','textarea'),'保存跟进',v=>{if(v.op==='申请停服复核')need(f.collection?.length,'请先记录已进行的催缴');act(v.op+'：'+v.proof,f.unit,s=>{let x=s.fees.find(y=>y.id===id);(x.collection??=[]).push(now()+' '+actor+' '+v.op+'：'+v.proof);if(v.op==='申请停服复核')s.office.unshift({id:uid(),unit:f.unit,related:id,type:'停服复核',actor,status:'待审批',reason:v.proof})})})};

