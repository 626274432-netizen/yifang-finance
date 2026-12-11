'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const file=path.join(__dirname,'samples','YF-QA-DRAFT.pdf');
const signed=path.join(__dirname,'samples','YF-QA-SIGNED.pdf');
async function upload(page,route,meta){
  const bytes=await fs.readFile(route==='/api/contract-sign'?signed:file),origin=new URL(page.url()).origin;
  const r=await page.request.post(origin+route,{headers:{Origin:origin,'X-Intake':'1','X-File-Meta':encodeURIComponent(JSON.stringify({...meta,filename:'虚构合同.pdf'}))},data:bytes});
  assert.equal(r.status(),200,await r.text());
}
async function sign(manager,lead,c,today){
  const origin=new URL(manager.url()).origin;
  const r=await manager.request.post(origin+'/api/contract-review',{headers:{Origin:origin,'X-Intake':'1'},data:{contract:c.id,version:c.flow.events.at(-1).id,action:'通过',proof:'隔离审批测试'}});
  assert.equal(r.status(),200,await r.text());
  await upload(lead,'/api/contract-sign',{contract:c.id,method:'纸质签署',signed:today,ref:'演练文件柜'});
}
module.exports={file,signed,upload,sign};

