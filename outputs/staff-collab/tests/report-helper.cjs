const assert=require('node:assert/strict');
module.exports=async function deliverReport(origin,maker,reviewer,owner,unit,period,evidence){
  const send=async(p,args)=>{
    const r=await p.request.post(origin+'/api/monthly-reports',{headers:{'X-Intake':'1',Origin:origin},data:{unit,period,...args}});
    assert.equal(r.status(),200,await r.text());return r.json();
  };
  const scan=await maker.request.get(origin+'/api/report-risk-options?'+new URLSearchParams({unit,period}));
  assert.equal(scan.status(),200);
  const riskChecks=(await scan.json()).map(({id,version})=>({id,version,decision:'仅内部留痕'}));
  const {id}=await send(maker,{id:null,revision:0,riskChecks,action:'提交审核',revenue:'5000',cost:'3000',expenses:'1000',
    profit:'800',tax:'50',paid:'50',source:'虚构账表与申报回执',services:'已完成隔离账务复核及申报。',confirmed:true});
  await send(reviewer,{id,revision:1,action:'审核通过'});
  const sent=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date()).replace(' ','T');
  await send(owner,{id,revision:2,action:'登记企微发送',sent,evidence,recipient:'虚构单位联系人'});
};
