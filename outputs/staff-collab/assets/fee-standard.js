'use strict';
function contractDiscount(contract){
  return '代理费折扣 '+(contract.discount/100)+'%';
}
function feeStandardTable(catalog,escape,contract=null){
  const price=n=>n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
  const table=(heads,rows)=>'<div class="sheet-scroll"><table class="sheet"><thead><tr>'+heads.map(x=>'<th>'+escape(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+escape(cell)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  // Annual rates are yuan; the contract stores hundredths of one percent.
  const net=(year,months)=>price(Math.round(year*contract.discount/(100*months))/100);
  const bands=Object.entries(catalog.bands).map(([name,items],index)=>{
    if(contract&&name!==contract.category)return '';
    const rows=items.map(([cap,year],i)=>{
      const row=[i===0?'未开票':(items[i-1][0]+' 万元 ＜ 累计金额'+(cap===null?'':' ≤ '+cap+' 万元')),cap===null?'—':price(year/12),price(year)];
      if(contract)row.push(cap===null?'—':net(year,12),net(year,1));
      return row;
    });
    if(index===2){
      const increment=['超过 3,000 万元，每增加 500 万元','加 250.00','加 3,000.00'];
      if(contract)increment.push('加 '+net(3000,12),'加 '+net(3000,1));
      rows.push(increment);
    }
    const notes=['仅开票申报，不含记账。超过 400 万元仅列年费。','含需要建账核算的个体工商户。超过 500 万元未列收费档位，须另行约定。','超过 3,000 万元且不足一个完整增量档，按合同核定。'];
    const heads=['计费档位','月标准（元）','年标准（元）'];
    if(contract)heads.push('折后月参考价（元）','折后年费（元）');
    return '<details'+(contract?' open':'')+'><summary>'+escape(name)+'</summary><p>'+notes[index]+'</p>'+table(heads,rows)+'</details>';
  }).join('');
  const rows=Object.entries(catalog.extras).map(([name,[low,high,unit,note]])=>[name,low===high?price(low):price(low)+'–'+price(high),unit,note||'']);
  const terms=contract?'<p><strong>'+escape(contractDiscount(contract))+'</strong> · 零申报签约价 '+price(contract.zero_fee/100)+' 元/月</p>':'';
  return terms+'<p>标准合同第六条第 2 款：有实际经营业务的代理费，按档位年费 × 签约折扣 ÷ 12 × 累计按档服务月数计算。月参考价四舍五入到分，结算时按累计金额取整到分。</p><p>计费金额含未开票收入。无开票且有未开票收入时先按合同核定折前基数。零申报按第 1 款约定月费，另办服务按各自约定价另计。</p>'+bands+
    '<h3>其他服务</h3>'+table(['服务项目','单价（元）','单位','服务范围'],rows)+'<p><a href="/api/fee-standard/image" target="_blank" rel="noopener">查看一方提供的收费表原图</a></p>';
}
