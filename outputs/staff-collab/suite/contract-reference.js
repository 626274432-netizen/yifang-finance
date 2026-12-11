'use strict';
cmd.contractTerms=async()=>{
  const response=await fetch('/api/fee-standard');
  if(!response.ok)throw Error('收费标准暂时无法读取');
  const data=await response.json();
  return dialog('2027 版合同计费依据',panel('固定计费',note('零申报与有业务月费按签约约定。'))+
    panel('标准计费','<p><a href="/intake#billing">按已签标准合同查看折后价</a></p>'+feeStandardTable(data,E))+panel('收款约定',note('标准年费按合同折扣和累计按档服务月数折算，抵扣前期已出账代理费。')));
};
