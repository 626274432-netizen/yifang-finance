const baseScan=scan;
scan=function(s){
baseScan(s);
const settledBills=new Set(s.fees.filter(bill=>unpaid(bill)<=0).map(bill=>bill.id));
for(const report of s.reports){
  if(report.type==='缴费通知书'&&report.status==='已生成'&&settledBills.has(report.source)){
    report.status='已失效';
  }
}
for(let r of s.risks){let f=r.kind==='费用'&&s.fees.find(f=>f.id===r.source);if(!f)continue;
let eligible=r.active&&unpaid(f)>0&&(unpaid(f)>=s.config.amount||days(f.due)>=s.config.days),current=s.reports.find(a=>a.type==='欠费预警草稿'&&a.source===r.id&&a.status==='待审核');
let snapshot=unpaid(f)+'|'+f.due;if(current&&(!eligible||current.snapshot!==snapshot)){current.status='已失效';current=null}if(eligible&&!current&&!s.reports.some(a=>a.type==='欠费预警报告'&&a.source===r.id&&a.snapshot===snapshot))s.reports.unshift({id:uid(),source:r.id,unit:r.unit,type:'欠费预警草稿',status:'待审核',time:now(),maker:'系统初审',snapshot,body:'服务期间：'+f.period+'\n付款到期日：'+f.due+'\n合同应收：'+money(f.amount)+'\n已抵/已收：'+money(f.paid)+'\n欠费余额：'+money(unpaid(f))+'\n请核对到账及缓交审批后交付。'});
for(let a of s.reports.filter(a=>a.type==='欠费预警报告'&&a.source===r.id)){if(!a.snapshot&&r.status==='已报告'){a.snapshot=snapshot;let draft=s.reports.find(x=>x.source===r.id&&x.status==='待审核');if(draft)draft.status='已审核出具'}if(a.snapshot!==snapshot&&a.status==='已生成')a.status='已失效'}
}};
const originalReview=cmd.review;
cmd.review=id=>{originalReview(id);let r=find('risks',id),draft=db.reports.find(a=>a.source===id&&a.type==='欠费预警草稿'&&a.status==='待审核');if(draft)$('fields').insertAdjacentHTML('afterbegin','<details><summary>系统已生成欠费预警草稿</summary><pre class="doc">'+E(draft.body)+'</pre></details>');
if(['待核对','待补件','待整改'].includes(r.status)){let choices=['主体与期间','原始凭据','金额或期限'];$('fields').insertAdjacentHTML('afterbegin',choices.map((t,i)=>sel('qc'+i,t+'核对',[['','待核对，请选择'],'与依据相符','存在差异','不涉及','资料不足'])).join(''));let old=callback;callback=v=>{v.proof=choices.map((t,i)=>t+'：'+v['qc'+i]).join('；')+'。'+v.proof;return old(v)}}};
const originalReport=cmd.report;cmd.report=id=>{let r=find('reports',id);if(r.status==='已失效')return dialog('历史文书（已失效）',note('数据已变化，此文书不可交付。')+'<pre class="doc">'+E(r.body)+'</pre>');originalReport(id);$('fields').insertAdjacentHTML('beforeend',btn('打印 / 另存 PDF','printreport',id))};
cmd.printreport=id=>{let r=find('reports',id),w=window.open('','_blank');need(w,'浏览器阻止了打印窗口');w.document.write('<!doctype html><meta charset="utf-8"><title>'+E(r.type)+'</title><style>body{padding:6%;font:16px/1.9 sans-serif}pre{white-space:pre-wrap;font:inherit}small{color:#566}</style><small>一方财务 · 本地演示文书</small><h1>'+E(r.type)+'</h1><p>'+E(un(r.unit))+'　'+E(r.time)+'</p><pre>'+E(r.body)+'</pre><p>制表：'+E(r.maker)+'</p>');w.document.close();w.focus();w.print()};
async function extract(f){if(/\.(xml|csv|txt|json)$/i.test(f.name))return f.text();if(!/\.(pdf|png|jpe?g|tiff?|heic|bmp)$/i.test(f.name))return '';try{let res=await fetch('http://127.0.0.1:18737/read',{method:'POST',headers:{'X-Yifang-Local':'1','Content-Type':'application/octet-stream'},body:f,signal:AbortSignal.timeout(28000)});if(res.ok)return (await res.json()).text}catch{}return ''}
let baseReceive=receive;
receive=function(group){baseReceive(group);let original=callback;callback=async v=>{let f=v.attachment;need(f.size>0&&f.size<=1048576,'文件须为非空且不超过 1 MB');let text=(await extract(f)).slice(0,30000);let matches=db.units.filter(x=>(!group||x.group===v.group)&&((text+f.name).includes(x.name)||(x.taxid&&(text+f.name).toUpperCase().includes(x.taxid))));
if(matches.length>1||v.unit&&matches.length===1&&v.unit!==matches[0].id){v.ambiguous=true;v.remark=(v.remark||'')+' 识别到多个主体或与所选单位不一致，请人工认领。'}else if(!v.unit&&matches.length===1)v.unit=matches[0].id;v.remark=[v.remark,text?'本地识别结果（待核验）：'+text.slice(0,2500):'未提取到可核验正文，请人工核对原件。'].filter(Boolean).join('\n');await original(v)}};
let originalDocStep=cmd.docstep;cmd.docstep=id=>{originalDocStep(id);let d=find('docs',id);$('fields').insertAdjacentHTML('afterbegin','<details><summary>查看识别结果与备注</summary><pre class="doc">'+E(d.remark||'无备注')+'</pre></details>')};
let baseMonths=views.months;views.months=()=>'<div class="tools">'+btn('导入月报数据','csvmonth')+btn('下载 CSV 样表','csvtemplate')+'</div>'+baseMonths();
cmd.csvtemplate=()=>download('月报导入样表.csv','\uFEFF单位,期间,收入,成本,申报截止日,税种\n'+(filter?un(filter):db.units[0].name)+','+period+',10000,8000,'+day(5)+',企业所得税预缴\n','text/csv;charset=utf-8');
function csvLines(src){let rows=[[]],value='',quoted=false;src=src.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');for(let i=0;i<src.length;i++){let c=src[i];if(c==='"'){if(quoted&&src[i+1]==='"'){value+='"';i++}else quoted=!quoted}else if(!quoted&&(c===','||c==='\n')){rows.at(-1).push(value.trim());value='';if(c==='\n')rows.push([])}else value+=c}need(!quoted,'CSV 引号未闭合');rows.at(-1).push(value.trim());return rows.filter(r=>r.some(Boolean))}
cmd.csvmonth=()=>dialog('导入月报数据',note('使用下载的 CSV 样表。仅新建或更新尚未审核的所属期；整份校验后再保存。')+F('attachment','CSV 文件','file'),'导入并送审',async v=>{need(v.attachment.size<1048576,'文件过大');let [heads,...rows]=csvLines(await v.attachment.text());need(heads?.join(',')==='单位,期间,收入,成本,申报截止日,税种'&&rows.length,'表头或内容不正确');act('导入月报 '+v.attachment.name+' · '+rows.length+' 行','',s=>{let seen=new Set;for(let [i,r] of rows.entries()){let [name,p,rev,cost,d,tax]=r,u=s.units.find(x=>x.name===name&&x.stage===4),existing=s.months.find(x=>x.unit===u?.id&&x.period===p);need(u&&(!filter||u.id===filter)&&r.length===6&&/^\d{4}-(0[1-9]|1[0-2])$/.test(p)&&/^\d{4}-\d\d-\d\d$/.test(d)&&!isNaN(Date.parse(d))&&[rev,cost].every(x=>/^\d+(\.\d{1,2})?$/.test(x))&&tax,'第 '+(i+2)+' 行：单位、所属期、金额或日期错误');need(!seen.has(u.id+p)&&(!existing||existing.stage<=2&&!existing.reviewer),'重复行或所属期已经复核');seen.add(u.id+p);let m=existing||{id:uid(),unit:u.id,period:p,major:'否',owner:actor,trail:[]};Object.assign(m,{stage:2,sales:cents(rev),cost:cents(cost),dataSource:v.attachment.name,deadline:d,taxes:tax,taxItems:parseTaxItems(tax,d)});(m.trail??=[]).push(now()+' 从 '+v.attachment.name+' 导入，等待独立复核');if(!existing)s.months.unshift(m)}})});
let baseFees=views.fees;
views.fees=()=>{
 const packages=new Map();
 for(const r of db.receipts.filter(r=>r.unit && (!filter||r.unit===filter) && r.kind==='包期预付' && r.end)){
  const id=r.unit+'|'+(r.contract||r.ref);
  if(!packages.has(id)||packages.get(id).end<r.end)packages.set(id,r);
 }
 return baseFees()+panel('包期预付续约',Array.from(packages.values()).filter(r=>days(r.end)>=-30).map(r=>
  row(E(un(r.unit))+' · '+E(r.contract||r.ref),tag('服务至 '+r.end+' · 请跟进续约','warn'))).join('')||'目前没有临近到期的包期服务。');
};
let baseLogs=views.logs;views.logs=()=>'<div class="tools">'+btn('导出业务交接包','handover')+'</div>'+baseLogs();cmd.handover=()=>{let unit=filter;need(unit,'请先在单位筛选器中选择一家单位');let items={unit:find('units',unit),exported:now(),operator:actor};for(let k of ['docs','months','jobs','fees','receipts','flows','risks','reports','logs'])items[k]=db[k].filter(x=>x.unit===unit).map(x=>{if(k==='docs'&&x.origin&&!x.data)return {...x,data:find('docs',x.origin)?.data||''};return x});download('客户交接包-'+un(unit)+'.json',JSON.stringify(items,null,2),'application/json');act('导出交接资料与未结事项',unit,()=>{})};

