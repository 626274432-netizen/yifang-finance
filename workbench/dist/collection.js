'use strict';
const moreTools=(...buttons)=>'<div class="tools">'+buttons.join('')+'</div>';
async function gateway(path,payload){
 const key=sessionStorage.getItem('yf-gateway-key');need(key,'请先点「连接本机服务」，选择 workbench/private/staff.key。');
 const res=await fetch('http://127.0.0.1:18738/staff/'+path,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const data=await res.json();need(res.ok,data.error||'服务未连接');return data;
}
cmd.connectLocal=after=>dialog('连接本机服务',note('仅员工选择工作台目录 workbench/private/staff.key。密钥仅保存在当前标签会话，请勿发送给客户。Mac 文件选择框可按 ⇧⌘G 输入目录。')+F('keyfile','工作人员密钥文件','file'),'连接',async v=>{
 sessionStorage.setItem('yf-gateway-key',(await v.keyfile.text()).trim());try{await gateway('status',{})}catch(err){sessionStorage.removeItem('yf-gateway-key');throw err}
 $('modal').close();say('本机服务已连接');if(typeof after==='function')await after()
});
let syncingInbox=false;
async function syncInbox(){
 if(syncingInbox)return;
 syncingInbox=true;
 try {
  const {rows}=await gateway('incoming',{known:db.docs.map(d=>d.id)});
  if(!rows.length)return say('暂无未导入的历史来件');
  for(const doc of rows){
   const bytes=Uint8Array.from(atob(doc.data.split(',')[1]),c=>c.charCodeAt(0));
   const content=(await extract(new File([bytes],doc.name))).slice(0,2500);
   const evidence=(doc.name+' '+content).toUpperCase();
   const found=db.units.filter(u=>evidence.includes(u.name.toUpperCase())||(u.taxid&&evidence.includes(u.taxid)));
   doc.remark=content?'本地识别结果（待核验）：'+content:'请人工核对原件。';
   if(found.length>1||(found.length===1&&found[0].id!==doc.unit)){
    doc.claimedUnit=doc.unit;doc.unit='';doc.status='待认领';
    doc.remark='提交主体与文件线索需复核。客户所选主体：'+un(doc.claimedUnit)+'。'+doc.remark;
   }
  }

  act('同步 '+rows.length+' 份客户交件','',s=>{for(let d of rows){
   if(s.docs.some(x=>x.id===d.id))continue;
   const prior=d.unit&&s.docs.find(x=>x.hash===d.hash&&x.unit===d.unit&&x.period===d.period);
   if(prior){d.origin=prior.origin||prior.id;d.data='';d.status='重复交接'}
   s.docs.unshift(d);
  }});
 }catch(e){say(e.message)}finally{syncingInbox=false}
}
cmd.pullInbox=()=>syncInbox();
cmd.checklist=()=>dialog('登记应交资料',U()+F('period','所属月份','month','',period)+F('items','应交项目（每行一项，可按账户分别列出）','textarea')+note('例如分别填写“工行基本户对账单”和“建行一般户对账单”。每项核验通过后才计入交齐。'),'保存清单',v=>{
 const items=[...new Set(v.items.split(/[\n、，,]/).map(k=>k.trim()).filter(Boolean))];
 need(items.length,'请填写应交项目');
 act('登记应交资料：'+items.join('、'),v.unit,s=>{
  const lists=s.checklists??=[];
  const old=lists.find(x=>x.unit===v.unit&&x.period===v.period);
  if(old)old.items=[...new Set([...old.items,...items])];else lists.push({unit:v.unit,period:v.period,items});
 });
});
function expectedLists(){
 const lists=new Map();
 function include(unit,month,items){
  const key=unit+'|'+month;
  if(!lists.has(key))lists.set(key,{unit,period:month,items:new Set()});
  for(const item of items)lists.get(key).items.add(item);
 }
 for(const grant of db.grants||[])for(const u of grant.scope||[])include(u.id,u.period,u.items);
 for(const list of db.checklists||[])include(list.unit,list.period,list.items);
 return [...lists.values()];
}
function matchingItems(list) {
 const docs=db.docs.filter(d=>d.unit===list.unit && d.period===list.period && !d.origin && d.status!=='重复交接' && d.source!=='开票工单归档');
 return [...list.items].map(item=>{
   const matching=docs.filter(d=>(d.checkItem??d.kind)===item);
   const verified=matching.some(d=>['双方交接确认','已归档'].includes(d.status));
   const status=verified?'已核验':matching.some(d=>d.status==='待核验')?'已收待核验':matching.length?'待补件':'待收';
   return {item,status};
 });
}
function documentChecklists(){
 return expectedLists().filter(list=>!filter||list.unit===filter).map(list=>{
   const items=matchingItems(list), verified=items.filter(x=>x.status==='已核验').length;
   const summary=verified===items.length?'本期交齐':('已核验 '+verified+' / '+items.length+' 项');
   return row('<b>'+E(un(list.unit))+'</b> · '+E(list.period)+'<br>'+fmt(summary),
     items.map(x=>tag(x.item+' · '+x.status,x.status==='已核验'?'':'warn')).join(' '));
 }).join('')||'暂无应交清单。';
}
const inboxStates={'全部':null,'待认领':['待认领'],'待核验':['待核验'],'待补件':['待补件'],'待交接确认':['双方交接确认'],'已归档':['已归档'],'重复交接':['重复交接']};
let inboxFilter='全部';
function inboxRows(){
 const states=inboxStates[inboxFilter];
 return getRows('docs').filter(d=>!states||states.includes(d.status));
}
cmd.inboxFilter=status=>{if(Object.hasOwn(inboxStates,status)){inboxFilter=status;render()}};
cmd.sharedInbox=()=>{inboxFilter='待认领';setEnterprise('');goto('docs')};
const oldDocsView=views.docs;
views.docs=()=>{
 const docs=getRows('docs'), shared=db.docs.filter(d=>!d.unit&&d.status==='待认领').length;
 const tabs=Object.entries(inboxStates).map(([name,states])=>btn(name+' '+docs.filter(d=>!states||states.includes(d.status)).length,'inboxFilter',name,name===inboxFilter)).join('');
 return moreTools(btn('登记企微开票委托','wechatInvoice'),btn('登记应交清单','checklist'),btn('连接本机服务','connectLocal'),btn('维护单位税号','taxid'))+
  panel('资料收件箱',moreTools(tabs)+(filter&&shared?btn('查看共享待认领来件（'+shared+'）','sharedInbox'):''))+
  oldDocsView()+panel('本期应交与缺件',documentChecklists());
};
cmd.taxid=()=>dialog('单位纳税识别号',U(false)+F('taxid','纳税识别号'),'保存',v=>{let taxid=v.taxid.toUpperCase();need(/^[A-Z0-9]{15,20}$/.test(taxid),'请核对税号（15–20位字母数字）');need(!db.units.some(u=>u.id!==v.unit&&u.taxid===taxid),'此税号已属于其他单位');act('维护单位税号',v.unit,s=>s.units.find(u=>u.id===v.unit).taxid=taxid)});
cmd.xlsxmonth=()=>{cmd.csvmonth();$('mt').textContent='导入 Excel 月报';$('fields').insertAdjacentHTML('afterbegin',note('使用首张工作表（sheet1），列为：单位、期间、收入、成本、申报截止日、税种。期间填 YYYY-MM，日期推荐 YYYY-MM-DD。需连接本机服务。'));let form=callback;callback=async v=>{need(v.attachment.name.endsWith('.xlsx')&&v.attachment.size<=1048576,'请选择 1 MB 以内 .xlsx 文件');const encoded=await new Promise((ok,no)=>{let r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=no;r.readAsDataURL(v.attachment)});let {csv}=await gateway('xlsx',{bytes:encoded});await form({...v,attachment:new File([csv],v.attachment.name)})}};

