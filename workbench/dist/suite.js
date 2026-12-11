'use strict';
const $=id=>document.getElementById(id), E=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])), uid=()=>crypto.randomUUID(), pad=n=>String(n).padStart(2,'0'), day=(n=0)=>{let d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}, now=()=>new Date().toLocaleString('zh-CN',{hour12:false}),money=n=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2}), cents=n=>Math.round(Number(n)*100), days=d=>Math.round((Date.parse(day())-Date.parse(d))/86400000);
const staff=['林会计 · 辅助','陈会计 · 主办','周会计 · 外勤','赵会计 · 质控','陆经理 · 总经理','出纳 · 收付款'],services=['代理记账','纳税申报','工商注册','工商变更','工商注销','开票协助','其他专项'],categories=['费用','暂估发票','税务申报','财务','涉税交易'],pages={home:'工作概览',clients:'客户与合同',docs:'资料交接',jobs:'业务工单',months:'申报与交付',fees:'服务收费',risks:'风险复核',flows:'四流与暂估',policy:'财税政策',office:'协同与审批',logs:'办理记录'},jobsFlow=['需求受理','材料核验','办理中','成果交付','已归档'],monthFlow=['票据交接','账务处理','主办审核','申报登记','缴款核对','财税回访','已交付'],clientFlow=['接洽','合同待审','待签署','待分组','服务中'];
const key='yf-service-suite-v2';let period=day().slice(0,7),savedVersion,actor=sessionStorage.getItem('yf-actor')||staff[0], page=location.hash.slice(1) in pages?location.hash.slice(1):'home', filter=sessionStorage.getItem('yf-company')||'',query='',callback,db;
function seed(){let u=(id,name,industry)=>({id,name,industry,group:'青禾企业服务群',contact:'王女士（演示）',region:'内蒙古',tax:'小规模纳税人',scope:'代理记账、纳税申报、工商变更',contract:'YF-DEMO-00'+id,team:'第一服务组',lead:staff[1],aux:staff[0],field:staff[2],stage:4});let s={units:[u('1','青禾商贸有限公司','商贸零售'),u('2','青禾咨询有限公司','咨询服务')],docs:[],jobs:[],months:[],fees:[],receipts:[],flows:[],risks:[],reports:[],policy:[],office:[],logs:[],config:{amount:200000,days:30}};
s.jobs.push({id:'j1',unit:'2',type:'工商变更',name:'营业地址变更',owner:staff[2],due:day(3),stage:1,trail:['客户已确认变更地址，待核验材料。']});
s.months.push({id:'m1',unit:'1',period,deadline:day(-2),stage:2,cost:800000,sales:1000000,owner:staff[0],major:'否',majorDone:false});
s.fees.push({id:'f1',unit:'2',period,amount:250000,paid:0,due:day(-35),memo:'代理服务费（示例）'});
s.receipts.push({id:'p1',unit:'1',amount:360000,left:360000,payer:'青禾商贸（演示）',ref:'DEMO-001',kind:'包期预付',end:day(50)});
s.flows.push({id:'t1',unit:'1',name:'包装材料采购',contract:'采购协议 CG-001',delivery:'入库单 RK-001',invoice:'部分到票 FP-001',fund:'回单 HK-001',counter:'示例供应商',payer:'其他单位',expected:1000000,invoiced:600000,paid:300000,due:day(-5),est:true,bankGap:0,bookGap:0,notes:'第一批货物已入库，代付依据待补。'});
s.flows.push({id:'t2',unit:'2',name:'咨询服务回款核对',contract:'咨询协议 ZX-003',delivery:'阶段验收单',invoice:'发票 FP-003',fund:'银行流水 HK-003',counter:'示例客户',payer:'合同相对方',expected:150000,invoiced:150000,paid:150000,due:day(),est:false,bankGap:20000,bookGap:0,notes:'账面与银行记录存在未达差额。'});
s.logs.push({time:now(),actor:'系统',unit:'',text:'建立本地演示工作区。示例交易、单位和人员均为虚构。'});return s}
function init(){let raw=localStorage.getItem(key);if(raw)return JSON.parse(raw);let s=seed(),old=localStorage.getItem('yf-intake-local-v1');if(old){let v=JSON.parse(old);for(let u of v.units||[]){let existing=s.units.find(x=>x.name===u.name);if(!existing){existing={...s.units[0],id:uid(),name:u.name,contact:'待补充',industry:'待补充',tax:'待核实'};s.units.push(existing)}Object.assign(existing,{group:u.group,scope:u.scope.join('、'),contract:u.contract});for(let r of (v.cases||[]).filter(r=>r.unit===u.id)){s.jobs.push({id:uid(),unit:existing.id,type:r.type,name:r.name,owner:r.owner||staff[0],due:day(3),stage:r.status==='已分派'?1:0,decision:r.status,trail:r.history||[]})}}}scan(s);localStorage.setItem(key,JSON.stringify(s));return s}
function act(text,unit,fn){let latest=localStorage.getItem(key);if(savedVersion!==undefined&&savedVersion!==latest){db=init();scan(db);savedVersion=localStorage.getItem(key);if($('modal').open)$('modal').close();render();say('其他标签页已更新，请重新打开记录核对后保存。');throw Error('其他标签页已更新，请重新打开记录核对后保存。')}let next=structuredClone(db);fn(next);scan(next);next.logs.unshift({time:now(),actor,unit,text});try{let encoded=JSON.stringify(next);localStorage.setItem(key,encoded);savedVersion=encoded}catch{throw Error('当前浏览器存储空间不足，未保存；请导出备份或缩小附件。')}db=next;if($('modal').open)$('modal').close();render();say('已保存：'+text)}
function say(t){$('toast').textContent=t;clearTimeout(say.timer);say.timer=setTimeout(()=>$('toast').textContent='',3400)}
function scan(s){let signals=[];function hit(kind,row,why,impact){signals.push({key:kind+row.id,kind,source:row.id,unit:row.unit,why,impact:String(impact),owner:staff[0]})}
for(let f of s.fees){let bal=f.amount-(f.cut||0)-f.paid;if(bal>0&&days(f.due)>0)hit(categories[0],f,'账单到期 '+f.due+'，尚未核销 '+money(bal),bal+':'+f.due)}
for(let t of s.flows){let diff=t.expected-t.invoiced;if(t.est&&diff>0&&days(t.due)>=0)hit(categories[1],t,'预计补票日 '+t.due+'，仍有 '+money(diff)+' 未匹配',diff+':'+t.due);if(t.bankGap||t.bookGap)hit(categories[3],t,'银行与账面差额 '+money(t.bankGap)+'；其他账表差额 '+money(t.bookGap),t.bankGap+':'+t.bookGap);let missing=['contract','delivery','invoice','fund'].filter(k=>!t[k]);if(missing.length||t.payer==='其他单位')hit(categories[4],t,(t.payer==='其他单位'?'付款主体与合同方不同；':'')+(missing.length?'缺'+missing.map(k=>({contract:'合同',delivery:'履约',invoice:'发票',fund:'资金'}[k])).join('、')+'依据':'请复核代付依据'),t.payer+':'+missing.join(','))}
for(const month of s.months){
 if(month.taxItems?.length){
  for(const item of month.taxItems)if(!item.filed&&days(item.due)>=0){
   hit(categories[2],{id:month.id+'/'+item.id,unit:month.unit},item.name+' · 申报期限 '+item.due+'，尚未登记该税种回执',item.due);
   signals[signals.length-1].owner=month.owner;
  }
 }else if(month.stage<=3&&days(month.deadline)>=0)hit(categories[2],month,'申报期限 '+month.deadline+'，尚未登记申报回执',month.deadline);
}
for(let r of s.risks)r.active=false;for(let sig of signals){let r=s.risks.find(x=>x.key===sig.key);if(!r){r={id:uid(),status:'待核对',ver:'演示规则 1.0',trail:[],...sig};s.risks.unshift(r)}else if(r.impact!==sig.impact){r.status='待核对';r.trail.push('依据更新，重新核对');Object.assign(r,sig)}r.active=true}
}
const find=(k,id)=>db[k].find(x=>x.id===id),un=id=>find('units',id)?.name||'未认领',opts=arr=>arr.map(x=>Array.isArray(x)?'<option value="'+E(x[0])+'">'+E(x[1])+'</option>':'<option>'+E(x)+'</option>').join(''),units=(active=false)=>enterpriseRows('units').filter(x=>!active||x.stage===4).map(x=>[x.id,x.name]), unpaid=x=>x.amount-(x.cut||0)-x.paid;
const btn=(name,cmd,id='',primary=false)=>'<button '+(primary?'class="primary" ':'')+'data-cmd="'+E(cmd)+'" data-id="'+E(id)+'">'+E(name)+'</button>',tag=(v,kind='')=>'<span class="pill '+kind+'">'+E(v)+'</span>',txt=E,fmt=(s)=>'<small>'+E(s)+'</small>', panel=(title,html)=>'<section class="panel"><h2>'+E(title)+'</h2>'+html+'</section>',table=(heads,rows)=>'<div class="panel scroll"><table><thead><tr>'+heads.map(x=>'<th>'+E(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table>'+(!rows.length?'<div class="empty">暂无符合条件的记录。</div>':'')+'</div>',row=(left,right)=>'<div class="row"><div>'+left+'</div><div>'+right+'</div></div>';
function goto(p){if(!(p in pages))return;page=p;location.hash=p;query='';render()}
function setEnterprise(id){
 filter=db.units.some(u=>u.id===id)?id:'';
 if(filter)sessionStorage.setItem('yf-company',filter);else sessionStorage.removeItem('yf-company');
 query='';
 render();
}
function enterpriseRows(k){
 const records=db[k]||[];
 if(!filter)return records;
 if(k==='policy'){
  const unit=find('units',filter);
  return records.filter(p=>unit&&(p.region==='全国'||p.region===unit.region)&&(p.tax==='全部'||p.tax===unit.tax));
 }
 return records.filter(x=>(k==='units'?x.id:x.unit)===filter);
}
const getRows=k=>enterpriseRows(k).filter(x=>!query||[un(x.unit),...Object.values(x).filter(v=>typeof v==='string'&&v.length<1800)].join(' ').includes(query));
function controls(){return '<div class="tools"><input id="q" aria-label="检索" placeholder="输入关键词，按回车查询" value="'+E(query)+'"></div>'}
function renderEnterprise(){
 const company=db.units.find(u=>u.id===filter);
 if(!company&&filter){filter='';sessionStorage.removeItem('yf-company')}
 const name=company?.name||'一方财务';
 $('brandName').textContent=name;
 $('brandScope').textContent=company?'当前服务企业 · 切换':'全部企业 · 切换';
 $('unitFilter').innerHTML=opts([['','全部企业（一方财务）'],...db.units.map(u=>[u.id,u.name])]);
 $('unitFilter').value=filter;
 $('crumb').textContent=name+'  /  '+pages[page];
 document.title=name+' · '+pages[page];
}
const defs={home:['运营总览','按单位看业务，按责任人办事项。'],clients:['客户与合同','从初次接洽、合同审批到签后分组。'],docs:['资料交接','收件、认领、核验与归档分别留痕。'],jobs:['业务工单','按合同范围派单，记录每次办理凭据。'],months:['申报与交付','按户按期办理，回执、缴款、回访分别确认。'],fees:['服务收费','应收、预收与到账分开，按实际差额催缴。'],risks:['风险复核','系统列出疑点，经办核实，独立复核后才能出报告。'],flows:['四流与暂估','按同一笔业务关联合同、履约、发票和资金。'],policy:['财税政策','登记原文、复核适用范围，将变化分派到具体单位。'],office:['协同与审批','本地岗位演练；审批、打卡及请假不会写入企业微信。'],logs:['办理记录','查看操作时间、演示岗位与业务依据。']};
function render(){let list=Object.keys(pages);$('nav').innerHTML=list.map((p,i)=>([0,1,6,9].includes(i)?'<div class="navcap">'+({0:'工作区',1:'客户服务',6:'财税风控',9:'运营管理'}[i])+'</div>':'')+'<button class="'+(p===page?'active':'')+'" data-cmd="nav" data-id="'+p+'"><i>'+pad(i+1)+'</i>'+pages[p]+'</button>').join('');$('actor').innerHTML=opts(staff);$('actor').value=actor;renderEnterprise();let actions={clients:['新客户接洽','client'],docs:['登记企微群来件','groupdoc'],jobs:['新建工单','job'],months:['建立月度服务','month'],fees:['生成应收账单','fee'],flows:['登记交易','flow'],policy:['登记政策','policy'],office:['提交协同事项','office'],logs:['导出工作区备份','backup'],risks:['运行系统初审','scan']};let a=actions[page];$('content').innerHTML='<div class="kicker">YIFANG   /   SERVICE DESK</div><div class="top"><div><h1>'+defs[page][0]+'</h1><p class="muted">'+defs[page][1]+'</p></div>'+(a?btn('＋ '+a[0],a[1],'',true):'')+'</div>'+(page==='home'?'':controls())+views[page]();if($('unitFilter'))$('unitFilter').value=filter}
const views={};
views.clients=()=>table(['单位 / 行业','合同 / 服务','服务组 / 客户群','阶段','操作'],getRows('units').map(u=>[E(u.name)+'<br>'+fmt(u.industry+' · '+u.tax),E(u.contract||'待拟定')+'<br>'+fmt(u.scope),E(u.team||'待分组')+'<br>'+fmt(u.group),tag(clientFlow[u.stage]),btn(u.stage===4?'查看档案':'办理下一步','clientstep',u.id)]));
views.docs=()=>'<div class="actions">'+btn('人工登记其他来件','doc')+btn('导出交接清单','exportdocs')+'</div>'+table(['材料 / 来源','归属单位','所属期','状态','操作'],inboxRows().map(d=>[E(d.name)+'<br>'+fmt(d.source+' · '+d.sender),E(un(d.unit)),E(d.period),tag(d.status==='双方交接确认'?'已核验，待交接确认':d.status,d.status==='待认领'?'warn':''),btn('处理','docstep',d.id)+(d.data?btn('原件','file',d.id):'')]));
views.jobs=()=>table(['工单 / 单位','负责人','期限','当前节点','操作'],getRows('jobs').map(j=>[E(j.name)+'<br>'+fmt(un(j.unit)),E(j.service?serviceAssignee(j):j.owner),E(j.due),tag(j.service?serviceStatus(j):j.wechatInvoice?.status|| (j.rosterPending?'名单待核':j.decision==='待补充约定'||j.decision==='不承接'?j.decision:jobsFlow[j.stage])),btn('办理 / 记录','jobstep',j.id)]));
views.months=()=>table(['单位 / 所属期','申报期限','服务进度','回访','操作'],getRows('months').map(m=>[E(un(m.unit))+'<br>'+fmt(m.period),E(m.deadline),tag(monthFlow[m.stage]),E(m.follow||'申报后排期'),btn('办理 / 明细','monthstep',m.id)+btn('分税种进度','taxDetails',m.id)+btn('征期成本报告','costreport',m.id)]))+reportList(['财税说明','征期成本报告']);
views.fees=()=>'<div class="actions">'+btn('登记到账 / 预付款','receipt')+btn('预警阈值','threshold')+'</div>'+table(['账单 / 期间','应收 / 已抵','剩余','到期日','操作'],getRows('fees').map(f=>[E(un(f.unit))+'<br>'+fmt(f.period),money(f.amount)+' / '+money(f.paid)+(f.cut?'<br>'+fmt('已减免 '+money(f.cut)):''),tag(money(unpaid(f)),unpaid(f)&&days(f.due)>0?'danger':''),E(f.due),btn('核销','allocate',f.id)+btn('缴费通知','notice',f.id)+btn('减免 / 缓交','concession',f.id)]))+panel('到账与预付款',getRows('receipts').map(r=>row(E(r.payer)+' · '+E(r.kind)+'<br>'+fmt((r.unit?un(r.unit):'合并款 · 待指定单位')+' / '+r.ref),money(r.amount)+' · 可用 '+money(r.left)+(r.end?'<br>'+fmt('服务至 '+r.end+(days(r.end)>=-30?' · 请跟进续约':'')):''))).join('')||'暂无到账')+reportList(['缴费通知书']);
views.risks=()=>table(['类别 / 单位','系统初审依据','当前负责人','人工状态','操作'],getRows('risks').map(r=>[tag(r.kind,'warn')+'<br>'+fmt(un(r.unit)),E(r.why)+'<br>'+fmt(r.ver+(r.active?' · 当前命中':' · 已不命中，待核查记录')),E(r.owner||'待分派'),E(r.status),btn('核对 / 复核','review',r.id)]))+reportList(['欠费预警报告','财税风险报告']);
views.flows=()=>table(['交易 / 单位','合同与履约','发票 / 资金','未到票','操作'],getRows('flows').map(t=>[E(t.name)+'<br>'+fmt(un(t.unit)),E(t.contract||'缺合同')+'<br>'+fmt(t.delivery||'缺履约依据'),money(t.invoiced)+' / '+money(t.paid),tag(money(Math.max(0,t.expected-t.invoiced)),t.est?'warn':''),btn('维护证据','flow',t.id)]));
views.policy=()=>table(['文件名称 / 文号','适用地区 / 起始期','状态','操作'],getRows('policy').map(p=>[E(p.name)+'<br>'+fmt(p.no),E(p.region)+' / '+E(p.start),tag(p.status),btn('查看 / 应用','polstep',p.id)]));
views.office=()=>table(['事项 / 说明','申请人','状态','操作'],getRows('office').map(o=>[E(o.type)+'<br>'+fmt(o.reason),E(o.actor),tag(o.status),btn('查看 / 审批','offstep',o.id)]));
views.logs=()=>table(['办理时间','操作人','客户单位','办理内容'],getRows('logs').map(l=>[E(l.time),E(l.actor),E(l.unit?un(l.unit):'工作区'),E(l.text)]));
function reportList(types){let items=getRows('reports').filter(r=>types.includes(r.type));return panel('已生成文书',items.map(r=>row(E(r.type)+' · '+E(un(r.unit))+'<br>'+fmt(r.time+' · '+r.status),btn('打开文书','report',r.id))).join('')||'<div class="empty">暂无文书。生成后可查看、打印及登记交付。</div>')}
function field(name,title,kind='text',values='',def=''){let base=' name="'+name+'"', optional=kind.endsWith('?');if(optional)kind=kind.slice(0,-1);if(!optional)base+=' required';let html=kind==='select'?'<select'+base+'>'+opts(values)+'</select>':kind==='textarea'?'<textarea'+base+' maxlength="2000">'+E(def)+'</textarea>':'<input'+base+' type="'+kind+'" '+(kind==='number'?'min="0" step="0.01"':kind==='text'?'maxlength="220"':'')+' value="'+E(def)+'">';return '<label>'+E(title)+html+'</label>'}
const F=field, sel=(n,t,v)=>F(n,t,'select',v),U=(active=true)=>sel('unit','服务单位',units(active)), amt=(n,t,d=0)=>F(n,t,'number','',d), note=t=>'<div class="note">'+E(t)+'</div>',hist=arr=>(arr||[]).map(x=>'<div class="stack">'+fmt(x)+'</div>').join(''), need=(b,msg)=>{if(!b)throw Error(msg)}, supervisor=()=>need(actor===staff[4],'请切换为总经理演示岗位办理。');
function dialog(title,fields,action,fn){$('mt').textContent=title;$('fields').innerHTML=fields+'<div class="err" id="error" role="alert"></div>';let unitSelect=$('fields').querySelector('select[name="unit"]');if(filter&&unitSelect&&Array.from(unitSelect.options).some(o=>o.value===filter))unitSelect.value=filter;$('mf').innerHTML=action?'<button class="primary" type="submit">'+E(action)+'</button>':'';callback=fn;if(!$('modal').open)$('modal').showModal()}
function download(name,data,type='text/plain;charset=utf-8'){let a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function createReport(s,type,unit,body,source){s.reports.unshift({id:uid(),type,unit,body,source,time:now(),maker:actor,status:'已生成'})}
function workdays(date,n){let d=new Date(date+'T12:00:00');while(n){d.setDate(d.getDate()+1);if(d.getDay()!==0&&d.getDay()!==6)n--}return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
const cmd={nav:goto,backup:()=>download('yifang-backup-'+day()+'.json',JSON.stringify(db,null,2),'application/json'),scan:()=>act('运行五类风险初审','',()=>{})};

