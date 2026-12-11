'use strict';
cmd.previousInvoice=async(request)=>{
 try {
  let {rows}=await gateway('invoices',{});
  rows=rows.filter(i=>!filter||i.unit===filter);
  cmd.invoiceHandle=id=>{
   const item=rows.find(x=>x.id===id);
   const unit=find('units',item.unit);
   const closed=['已交付发票','已领取'].includes(item.status);
   const covered=unit?.scope?.includes('开票');
   const fields=closed ? note('正式发票编号：'+item.number) :
     sel('status','下一步',['已受理','待补资料','已交付发票'])+
     note(covered?'档案已列开票服务，请核实本笔委托。':'单位档案未列开票服务。受理或交付前，请核对补充委托依据。')+
     F('basis','合同或补充委托依据（受理、交付时必填）','text?','',item.basis||'')+
     F('note','给客户的说明')+F('number','发票号码（交付时必填）','text?')+
     F('file','已正式开具的 PDF 原件（交付时必填）','file?');
   dialog('客户开票委托',note(un(item.unit)+' · '+item.status+' · '+item.label)+
     '<p>'+E(item.buyer)+' / '+E(item.amount)+' 元</p><p>'+E(item.detail)+'</p>'+
     fmt(item.supplement||'')+fields,closed?'':'保存处理结果',async v=>{
      if(v.status!=='待补资料')need(v.basis,'请填写经核实的合同或补充委托依据。');
      let file='';
      if(v.status==='已交付发票'){
       need(v.number&&v.file?.size>0&&v.file.size<=1048576,'需填写发票号及上传 1MB 内的正式 PDF');
       file=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=no;reader.readAsDataURL(v.file)});
      }
      await gateway('invoice',{id,status:v.status,note:v.note,number:v.number,basis:v.basis,file});
      act('客户开票委托 '+id+'：'+v.status,item.unit,s=>{
       let job=s.jobs.find(j=>j.invoiceRequest===id);
       if(!job){
        job={id:uid(),invoiceRequest:id,unit:item.unit,name:'委托开票 · '+item.buyer,type:'开票协助',owner:unit?.lead||actor,due:day(1),stage:0,trail:[]};
        s.jobs.unshift(job);
       }
       job.stage=v.status==='已交付发票'?4:v.status==='待补资料'?1:2;
       job.trail.push(now()+' '+actor+' '+v.status+' · '+v.note+(v.basis?' · 依据 '+v.basis:'')+(v.number?' · 发票号 '+v.number:''));
      });
    });
  };
  if(request&&rows.some(r=>r.id===request))return cmd.invoiceHandle(request);
  dialog('客户提交的开票委托',rows.map(i=>row(E(un(i.unit)+' · '+i.buyer)+'<br>'+fmt(i.label+' / '+i.status),btn('查看办理','invoiceHandle',i.id))).join('')||note('暂无委托。客户可从授权收集入口提交。'));
 } catch(e){say(e.message)}
};
const regularJobStep=cmd.jobstep;
cmd.jobstep=id=>{
 const job=find('jobs',id);
 if(job?.service)return openClientService(job);
 if(job?.rosterPending){
   return dialog('工资与社保名单待核',note(un(job.unit)+' · '+job.period)+hist(job.trail)+
     sel('result','名单核对结果',[['','请选择'],'已按人员核对一致','差异已核实并有说明','需继续补资料'])+
     F('proof','名单版本、逐人核对依据或差异说明','textarea'),'保存核对',v=>{
       need(actor===job.owner,'请由本工单经办人核对');
       act('人员名单核对 · '+v.result,job.unit,s=>{
         const j=s.jobs.find(x=>x.id===id);
         j.trail.push(now()+' '+actor+' · '+v.result+' · '+v.proof);
         if(v.result!=='需继续补资料'){j.rosterPending=false;j.stage=4}
       });
   });
 }
 if(job?.wechatInvoice)return openWechatInvoice(job);
 if(job?.invoiceRequest)return cmd.previousInvoice(job.invoiceRequest);
 return regularJobStep(id);
};
function newWechatInvoice(sourceDoc, selectedUnit, description=''){
 const unit=sourceDoc?.unit||selectedUnit||filter;
 const existing=sourceDoc&&db.jobs.find(j=>j.wechatInvoice?.sourceDoc===sourceDoc.id);
 if(existing)return openWechatInvoice(existing);
 const form=sel('unit','受托开票单位',[['','请选择服务单位'],...units()])+
   (sourceDoc?note('来源资料：'+sourceDoc.name):'')+F('sender','企微联系人','text','',sourceDoc?.sender||'')+
   F('chat','来源会话或服务群','text','',sourceDoc?.group||db.units.find(u=>u.id===unit)?.group||'')+
   F('buyer','购买方抬头')+F('taxid','购买方税号（如适用）','text?')+F('detail','开票内容及客户要求','textarea','',description)+
   amt('amount','价税合计（元）')+sel('contractState','交易合同',[['','请选择'],'已取得','待补合同'])+
   F('contractRef','合同编号或归档位置（已取得时必填）','text?')+
   F('suppDue','补合同跟进日（待补时必填）','date?','',day(7))+
   sel('owner','办理人',staff)+F('due','约定反馈日期','date','',day(1));
 dialog('登记企微开票委托',form,'建立开票工单',v=>{
   need(!sourceDoc||sourceDoc.unit===v.unit,'关联来件与受托单位不一致');
   need(cents(v.amount)>0,'请填写正数金额');
   const missing=v.contractState==='待补合同';
   need(missing?v.suppDue:v.contractRef,missing?'请填写补合同跟进日':'请填写合同编号或位置');
   act('收到企微开票委托 · '+v.buyer,v.unit,s=>{
     need(!sourceDoc||!s.jobs.some(j=>j.wechatInvoice?.sourceDoc===sourceDoc.id),'此来件已关联委托');
     const owner=s.units.find(u=>u.id===v.unit);
     const invoice={sender:v.sender,chat:v.chat,buyer:v.buyer,taxid:v.taxid,amount:cents(v.amount),
       detail:v.detail,status:missing?'待补资料':'待受理',sourceDoc:sourceDoc?.id,
       contractState:v.contractState,contractRef:v.contractRef,
       supplement:missing?{due:v.suppDue,owner:owner?.aux||actor,status:'待补'}:null};
     s.jobs.unshift({id:uid(),unit:v.unit,type:'开票协助',name:'委托开票 · '+v.buyer,owner:v.owner,due:v.due,
       stage:missing?1:0,wechatInvoice:invoice,trail:[now()+' '+actor+' · 登记企微委托 · '+v.chat+' / '+v.sender+' · '+v.contractState]});
   });
 });
 const controls=$('form').elements;
 if(unit)controls.unit.value=unit;
 const changeUnit=()=>{const u=db.units.find(x=>x.id===controls.unit.value);controls.owner.value=u?.lead||staff[1];controls.chat.value=u?.group||''};
 if(!sourceDoc)controls.unit.onchange=changeUnit;
 else controls.unit.innerHTML=opts([[sourceDoc.unit,un(sourceDoc.unit)]]);
 controls.owner.value=db.units.find(x=>x.id===unit)?.lead||staff[1];
 const toggle=()=>{controls.contractRef.closest('label').hidden=controls.contractState.value!=='已取得';controls.suppDue.closest('label').hidden=controls.contractState.value!=='待补合同'};
 controls.contractState.onchange=toggle;toggle();
}
cmd.wechatInvoice=()=>newWechatInvoice();
cmd.invoiceFromDoc=id=>{const doc=find('docs',id);need(doc?.unit,'请先认领资料');newWechatInvoice(doc)};
cmd.issue=()=>cmd.showInvoiceJobs();
cmd.linkInvoiceDoc=id=>{
 const doc=find('docs',id);
 const options=db.jobs.filter(j=>j.unit===doc.unit&&j.wechatInvoice&&j.stage<4);
 dialog('关联已有开票委托',note(un(doc.unit)+' · '+doc.name)+
   sel('job','对应工单',[['','请选择'],...options.map(j=>[j.id,j.wechatInvoice.buyer+' / '+money(j.wechatInvoice.amount)+' / '+j.due])])+
   sel('use','用途',['业务佐证','补回交易合同'])+F('proof','关联依据／合同编号'),'保存关联',v=>{
    const job=options.find(j=>j.id===v.job);
    need(job&&doc.unit&&job.unit===doc.unit,'请选择本单位工单');
    if(v.use==='补回交易合同'){
      need(['双方交接确认','已归档'].includes(doc.status),'请先核验合同来件');
      need(job.wechatInvoice.supplement?.status==='待补','此委托没有待补合同');
    }
    act('来件关联开票委托 · '+v.use,doc.unit,s=>{
      const j=s.jobs.find(x=>x.id===job.id),invoice=j.wechatInvoice;
      invoice.evidence=[...new Set([...(invoice.evidence||[]),id])];
      if(v.use==='补回交易合同')completeContract(j,v.proof,id);
      j.trail.push(now()+' '+actor+' · '+v.use+' · '+doc.name+' · '+v.proof);
      (s.docs.find(d=>d.id===id).trail??=[]).push(now()+' '+actor+' · 关联委托 '+j.id);
    });
 });
};
function completeContract(job,ref,docid){
 const inv=job.wechatInvoice;
 inv.contractState='已取得';inv.contractRef=ref;inv.contractDoc=docid;
 inv.supplement.status='已补回';inv.status='待受理';job.stage=0;
}
function openWechatInvoice(job){
 const inv=job.wechatInvoice;
 const stages={'待受理':['受理委托','通知客户补资料'],'待补资料':['受理委托','通知客户补资料'],'办理中':['通知客户补资料','登记已开票'],'待企微交付':['登记企微已发送'],'企微已发送':['登记客户已确认']};
 const missing=inv.supplement?.status==='待补';
 const options=missing?['登记补回合同']:stages[inv.status]||[];
 const detail=note(un(job.unit)+' · '+inv.status)+'<p>'+E(inv.buyer)+(inv.taxid?' · '+E(inv.taxid):'')+' · '+money(inv.amount)+'</p><p>'+E(inv.detail)+'</p>'+fmt('企微 '+inv.chat+' / '+inv.sender)+hist(job.trail)+(inv.docid?btn('下载已开票原件','file',inv.docid):'');
 const linkedDocs=db.docs.filter(d=>d.unit===job.unit&&(d.data||d.archiveFile)&&!d.origin&&['双方交接确认','已归档'].includes(d.status));
 const evidence=note([inv.contractRef?'交易合同 '+inv.contractRef:inv.contractState,missing?'待补合同 · '+inv.supplement.owner+' · '+inv.supplement.due:'',inv.number?'正式票号 '+inv.number:'',inv.archiveRef?'原件位置 '+inv.archiveRef:''].filter(Boolean).join(' / ')||'历史委托，请核实受理依据')+
   (inv.sourceDoc?btn('查看来源资料','docstep',inv.sourceDoc):'')+(inv.contractDoc?btn('下载合同依据','file',inv.contractDoc):'')+
   (inv.evidence||[]).filter(d=>d!==inv.contractDoc&&d!==inv.sourceDoc).map(d=>btn('查看佐证 · '+(find('docs',d)?.name||'文件'),'docstep',d)).join('');
 const form=options.length?sel('step','办理动作',options)+F('proof',missing?'补回合同的核对记录':inv.status==='待企微交付'?'企微收件人及实际发送凭据':inv.status==='企微已发送'?'企微回复人及确认内容':'办理依据（受理填合同，已开票填发票号及原件位置）','textarea')+(missing?sel('contractDoc','已核验的合同原件（或填写纸件归档位置）',[['','填写归档位置'],...linkedDocs.map(d=>[d.id,d.name])]).replace(' required','')+F('contractRef','合同编号／归档位置','text?'):'')+
   (inv.status==='办理中'?F('number','正式发票号码（登记已开票时必填）','text?')+F('archiveRef','原件归档位置（未上传 PDF 时必填）','text?')+F('pdf','归档已开具的 PDF（如有）','file?'):''):'';
 dialog('企微开票工单',detail+evidence+form,options.length?'保存办理记录':'',async v=>{
  const status={'受理委托':'办理中','通知客户补资料':'待补资料','登记已开票':'待企微交付','登记企微已发送':'企微已发送','登记客户已确认':'客户已确认'}[v.step];
  if(missing){
   need(v.contractRef||v.contractDoc,'请关联已核验文件或填写合同归档位置');
   need(!v.contractDoc||linkedDocs.some(d=>d.id===v.contractDoc),'请选择本单位的依据');
   return act('补回交易合同 · '+job.name,job.unit,s=>{
     const x=s.jobs.find(j=>j.id===job.id);
     completeContract(x,v.contractRef||find('docs',v.contractDoc).name,v.contractDoc);
     x.trail.push(now()+' '+actor+' · 补回合同 · '+x.wechatInvoice.contractRef+' · '+v.proof);
   });
  }
  if(v.step==='登记已开票')need(v.number&&(v.pdf?.size||v.archiveRef),'须填写正式发票号码，并上传原件或填写归档位置');
  let attachment;
  if(v.pdf?.size){
   need(v.step==='登记已开票'&&v.pdf.size<=1048576,'请选择登记已开票，原件上限 1 MB');
   const bytes=await v.pdf.arrayBuffer();
   need(new TextDecoder().decode(bytes.slice(0,5))==='%PDF-','请上传有效的 PDF 文件');
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
   const data=await new Promise((ok,no)=>{let reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(v.pdf)});
   attachment={id:uid(),unit:job.unit,period:day().slice(0,7),name:v.pdf.name,data,hash,kind:'发票',status:'已归档',source:'开票工单归档',sender:actor,time:now(),trail:[v.proof]};
  }
  act('开票委托 · '+v.step,job.unit,s=>{
   const x=s.jobs.find(j=>j.id===job.id);
   if(attachment){s.docs.unshift(attachment);x.wechatInvoice.docid=attachment.id}
   if(v.step==='登记已开票'){x.wechatInvoice.number=v.number;x.wechatInvoice.archiveRef=v.archiveRef||attachment?.name}
   x.wechatInvoice.status=status;x.stage={'办理中':2,'待补资料':1,'待企微交付':3,'企微已发送':3,'客户已确认':4}[status];
   x.trail.push(now()+' '+actor+' · '+v.step+'：'+v.proof);
  });
 });
}
const jobsWithWechat=views.jobs;views.jobs=()=>serviceTiles(filter)+moreTools(btn('登记企微开票委托','wechatInvoice'))+jobsWithWechat();
const flowDesk=views.flows;
views.flows=()=>moreTools(btn('登记企微开票委托','wechatInvoice'),btn('查看开票工单','showInvoiceJobs'))+flowDesk();
cmd.showInvoiceJobs=()=>dialog('开票工单',moreTools(btn('登记新委托','wechatInvoice'))+(getRows('jobs').filter(j=>j.type==='开票协助').map(j=>row(E(un(j.unit)+' · '+j.name),btn('查看办理','jobstep',j.id))).join('')||note('暂无开票委托。')));

let monthlyReportAction=cmd.monthstep;cmd.monthstep=id=>{let m=find('months',id);if(m.stage===3||m.stage===4)return cmd.taxDetails(id);if(m.stage===5&&m.followed)return dialog('月度交付',note('财税说明已进入文书流程。正文经独立复核并交付后，将自动完成本期交付。'));if(m.stage===5)return cmd.followup(id);return monthlyReportAction(id)};
const finalScan=scan;scan=function(s){finalScan(s);for(let m of s.months){let doc=s.reports.find(r=>r.type==='财税说明'&&r.source===m.id&&r.version);if(doc&&m.stage>=5)m.stage=['已交付','客户已确认'].includes(doc.status)?6:5}}
cmd.integration=()=>dialog('接入状态',[
 ['企微客户沟通','客户在企业微信发送材料和委托。员工在本台登记、办理和记录企微交付回执。'],
 ['企微内部通知','风险复核可选单个成员预览并发送。需配置一方自建应用、可信 IP 和成员映射；正式账号尚待联调。'],
 ['企微审批与考勤','演示数据在本机，尚未同步企微原生审批或考勤。'],
 ['企微会话存档 / 电子签','群档案接口的配置、试点群及最近拉取结果见「企微接口与授权」。电子签署结果由员工核验。'],
 ['财务软件 / 银行流水','CSV 和 XLSX 月报可导入，人工确认到账；尚未获取软件及支付接口授权。'],
 ['税务开票','可受理、退补及交付已经开出的 PDF；本系统不直接向税务平台出票。']
].map(([a,b])=>row(E(a),fmt(b))).join(''));
let deskOffice=views.office;views.office=()=>moreTools(btn('查看真实接入状态','integration'),btn('历史收件与委托','legacyIntake'))+deskOffice();


cmd.legacyIntake=()=>dialog('历史业务记录',note('已在浏览器归档的资料和工单可直接在对应模块查看。以下用于读取旧版后台保存的记录。')+moreTools(btn('导入历史来件','pullInbox'),btn('查看历史开票委托','previousInvoice')));
