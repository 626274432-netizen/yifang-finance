'use strict';
const wecomApi=(name,data={})=>gateway('bridge-'+name,data);
const beforeWecomDocs=views.docs;
views.docs=()=>moreTools(btn('企微自动收件','wecomCenter'))+beforeWecomDocs();
const beforeWecomOffice=views.office;
views.office=()=>moreTools(btn('企微接口与授权','wecomCenter'))+beforeWecomOffice();
const wecomTime=ts=>new Date(ts).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
function wecomAction(fn){return async(...args)=>{try{await fn(...args)}catch(e){say(e.message)}}}
cmd.wecomCenter=wecomAction(async()=>{
 if(!sessionStorage.getItem('yf-gateway-key'))return cmd.connectLocal(cmd.wecomCenter);
 const s=await wecomApi('info'),h=s.heartbeat;
 const worker=!h?'尚无采集记录':h.error?h.error:
  ((Date.now()-h.checked*1000>120000?'上次连接，等待更新':'已成功拉取')+' · '+wecomTime(h.checked*1000)+' · 游标 '+h.seq);
 dialog('企业微信接入',note(s.corp?'本机已登记企业 ID':'尚未登记企业 ID')+
  row('员工自建应用',tag(s.app?'已配置':'待授权')+btn('配置应用','wecomSetup',s.corp)+btn('验证应用身份','wecomVerify'))+
  row('客户群绑定',btn('从企微选择客户群','wecomGroups'))+
  s.rooms.map(r=>row(E(r.service_group),fmt(r.room))).join('')+
  row('会话内容存档',tag(s.configured?'本机已登记':'待管理员配置')+btn('核对存档授权','wecomArchiveVerify'))+
  note('采集记录：'+worker)+moreTools(btn('同步收件箱','syncArchive'))+
  fmt('仅拉取已绑定群的文件和图片。收到后须确认资料所属月份，核验通过后计入清单。'));
});
cmd.wecomSetup=corp=>dialog('配置企微自建应用',note('输入一方管理后台的应用参数，校验应用身份后保存到本机。已配置时如需修改岗位映射，请重新填写完整映射。')+
 F('corp','企业 CorpID','text','',corp)+F('agent','自建应用 AgentID')+F('secret','应用 Secret','password')+
 F('members','岗位成员映射（每行：工作台岗位全名=企微UserID；无需提醒可留空）','textarea?'),
 '验证并保存',async v=>{const members={};for(const line of v.members.split('\n').filter(x=>x.trim())){
 const [name,user,...extra]=line.split('=').map(x=>x.trim());need(staff.includes(name)&&user&&!extra.length,'请按岗位全名=UserID填写');members[name]=user}
 const r=await wecomApi('setup',{...v,members});$('modal').close();say('企微应用身份已验证：'+r.app)});
cmd.wecomVerify=wecomAction(async()=>{const r=await wecomApi('verify');say('企微已确认应用：'+r.name)});
cmd.wecomArchiveVerify=wecomAction(async()=>{
 const r=await wecomApi('verify-archive');
 dialog('存档授权核对',note('企微已返回当前生效的存档成员数：'+r.members+' 人。群附件收件结果以实际收件记录为准。'));
});
cmd.wecomGroups=wecomAction(async(cursor='')=>{
 const r=await wecomApi('groups',{cursor});
 dialog('选择企微客户群',note('先查看企微返回的群名称和群主，再绑定到已有的本地服务群。')+
 (r.rooms.map(id=>row(E(id),btn('核对群名称','wecomGroup',id))).join('')||note('这个应用的可见范围内暂无客户群。'))+
 (r.next?btn('下一页','wecomGroups',r.next):''));
});
cmd.wecomGroup=wecomAction(async room=>{
 const r=await wecomApi('group',{room}),groups=[...new Set(db.units.filter(u=>u.stage===4&&u.group).map(u=>u.group))];
 dialog('绑定试点客户群',note('企微群名：'+(r.name||'未命名')+' · 群主 UserID：'+r.owner)+
 sel('group','本地服务群',[['','请选择已获授权的对应服务群'],...groups])+
 note('绑定后采集器会处理该群在企业授权范围内的附件。'), '保存群绑定',async v=>{
 await wecomApi('bind',{room,group:v.group});act('绑定企微群 '+room+' 至 '+v.group,'',()=>{})});
});
async function archiveFile(id){
 const r=await wecomApi('file',{id});return Uint8Array.from(atob(r.bytes),c=>c.charCodeAt(0));
}
let importingArchive=false;
async function syncArchive(manual=false){
 if(importingArchive||(!manual&&($('modal').open||document.hidden)))return;
 if(!sessionStorage.getItem('yf-gateway-key')){if(manual)cmd.connectLocal();return}
 importingArchive=true;
 try{
  const after=db.archiveCursor?.seq||0,r=await wecomApi('queue',{after});
  if(db.archiveCursor?.corp&&r.corp!==db.archiveCursor.corp)throw Error('企业身份已变更，请核对工作区');
  if(!r.rows.length){if(manual)say('暂无新存档附件，请查看采集记录');return}
  const docs=[];
  for(const m of r.rows){
   const units=db.units.filter(u=>u.group===m.service_group);
   let recognised='';
   if(!m.problem&&m.size<=1048576){const raw=await archiveFile(m.id);recognised=(await extract(new File([raw],m.name))).slice(0,2300)}
   const text=(m.name+' '+recognised).toUpperCase();
   const clues=units.filter(u=>text.includes(u.name.toUpperCase())||(u.taxid&&text.includes(u.taxid.toUpperCase())));
   docs.push({id:m.id,unit:'',period:'',archiveFile:!m.problem,archiveProblem:m.problem,archiveRoom:m.room,
    archiveSeq:m.seq,source:'企微会话存档',group:m.service_group,sender:m.sender,time:wecomTime(m.sent),
    hash:m.hash,name:m.name,kind:['发票','合同','回单','入库','验收'].find(k=>text.includes(k))||'其他资料',
    status:'待认领',remark:[m.problem,clues.length===1?'建议单位：'+clues[0].name:'请核实资料归属',recognised].filter(Boolean).join('\n'),trail:[]});
  }
  if(!manual&&$('modal').open)return;
  act('同步 '+docs.length+' 份企微群来件','',s=>{
   for(const d of docs){if(!s.docs.some(x=>x.id===d.id))s.docs.unshift(d)}
   s.archiveCursor={corp:r.corp,seq:Math.max(r.rows.at(-1).seq,s.archiveCursor?.seq||0)}});
 }catch(e){if(manual)say(e.message)}finally{importingArchive=false}
}
cmd.syncArchive=()=>syncArchive(true);
setInterval(()=>syncArchive(),30000);
const priorFile=cmd.file;
cmd.file=wecomAction(async id=>{
 const d=find('docs',id),origin=d.origin?find('docs',d.origin):d;
 if(!origin?.archiveFile)return priorFile(id);
 const bytes=await archiveFile(origin.id);download(d.name,bytes,'application/octet-stream');
});
