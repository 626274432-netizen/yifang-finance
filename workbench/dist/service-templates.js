'use strict';

// Each field is [storage key, staff-facing label, input type or available choices].
const serviceTemplates = {
  intake: {
    name:'新户接账与建账', period:'month', periodLabel:'首次服务月份', prep:'编制首次交接清册',
    result:'首次交接清册与期初核对表',
    fields:[
      ['mode','接账情形',['新设企业首次建账','承接原有账套']],
      ['cutoff','交接分界日','date'], ['lastPeriod','原账最后申报属期（承接旧账时填写）','month?'],
      ['inventory','资料交接清册（资料、期间、数量及存放位置）','textarea'],
      ['balances','期初余额核对（银行账户、往来及期初依据）','textarea'],
      ['issues','历史遗留和缺件（无遗留时填写“无”）','textarea'],
      ['issueOwner','遗留事项责任人（有遗留时填写）','staff?'],
      ['issueDue','遗留事项跟进日期（有遗留时填写）','date?']
    ],
    steps:[
      ['setup','登记建账结果','账套编号、启用会计期间及期初核对记录'],
      ['handover','登记双方交接','移交人、接管人及双方确认凭据']
    ]
  },
  payroll: {
    name:'工资个税与社保经办', period:'month', periodLabel:'工资所属月', prep:'核算工资与人员变动',
    result:'工资核算表与个税社保办理清单',
    fields:[
      ['payrollMode','本月发薪情况',['有工资明细','本月无发薪，已核实']],
      ['roster','人员变动、差异及处理（无变动也须核对）','textarea'],
      ['source','考勤、工资和扣缴数据的来源或版本','text'],
      ['payroll','工资明细（可从 Excel 粘贴）','payroll']
    ],
    steps:[
      ['rosterChange','登记参保增减结果','参保增减回执或本期无变动的核对依据'],
      ['iit','登记个税申报','本期个税申报回执或依法无需办理的依据'],
      ['social','登记社保费申报','社保费申报凭据或依法无需办理的依据'],
      ['iitPay','核对个税缴款','完税凭据、扣款结果或无应缴依据','iit'],
      ['socialPay','核对社保费缴款','社保费缴款回单或无应缴依据','social']
    ]
  },
  income: {
    name:'企业所得税年度汇算', period:'year', periodLabel:'纳税年度', prep:'编制年度纳税调整底稿',
    result:'年度纳税调整与补退税跟踪表',
    fields:[
      ['profit','账载利润总额（元，可为负数）','signed'],
      ['increases','年度纳税调增额（元）','amount'], ['decreases','年度纳税调减额（元）','amount'],
      ['adjustment','调整明细、暂估补票及优惠核对依据','textarea'],
      ['liability','按适用申报表核定的年度实际应纳所得税额（元）','amount'],
      ['prepaid','申报表已预缴及其他可抵税额合计（元）','amount']
    ],
    steps:[['return','登记年度申报','正式年度申报回执号／归档位置'],['settle','登记补退税结果','完税、退税、抵缴或零差额凭据','return']]
  },
  annual: {
    name:'市场监管企业年报', period:'year', periodLabel:'年报年度', prep:'编制企业年报确认稿',
    result:'年报企业确认稿与公示记录',
    fields:[
      ['registration','登记、经营状态及联系信息核对','textarea'],
      ['equity','股东、出资及变动情况（按主体适用项）','textarea'],
      ['financial','财务及其他应报数据，或核实后的附表位置','textarea'],
      ['disclosure','公示选项及企业确认范围','textarea']
    ],
    steps:[['publish','登记年报公示','官方公示结果、提交编号或归档位置']]
  }
};
const payrollColumns=['人员编号','姓名','应发工资','个人社保','个人公积金','已核个税','其他扣款'];
function serviceMoney(value,allowNegative=false) {
  const pattern=allowNegative?/^-?\d+(\.\d{1,2})?$/:/^\d+(\.\d{1,2})?$/;
  const text=String(value??'').trim();
  need(pattern.test(text),'金额请填写至分的数字');
  const amount=cents(text);
  need(Number.isSafeInteger(amount),'金额超出可处理范围');
  return amount;
}
function readPayroll(text){
  const seen=new Set(), lines=text.trim().split(/\r?\n/).filter(line=>line.trim());
  const result=[];
  for(const [index,line] of lines.entries()){
    const cells=line.split(/\t|[|｜]/).map(v=>v.trim());
    if(index===0 && cells.join('|')===payrollColumns.join('|'))continue;
    need(cells.length===7&&cells[0]&&cells[1],'工资表第 '+(index+1)+' 行须有人员编号、姓名和五项金额；可用制表符或 | 分隔');
    need(!seen.has(cells[0]),'工资表人员编号重复：'+cells[0]);
    seen.add(cells[0]);
    const [gross,social,housing,tax,other]=cells.slice(2).map(v=>serviceMoney(v));
    const net=gross-social-housing-tax-other;
    need(net>=0,'请核实 '+cells[0]+' 的扣款，实发金额为负');
    result.push({employee:cells[0],name:cells[1],gross,social,housing,tax,other,net});
  }
  need(result.length,'请填写本月工资明细');
  return result;
}
function payrollSummary(rows){
  return '共 '+rows.length+' 人 · 应发 '+money(rows.reduce((n,r)=>n+r.gross,0))+
    ' · 已核个税 '+money(rows.reduce((n,r)=>n+r.tax,0))+' · 实发 '+money(rows.reduce((n,r)=>n+r.net,0));
}
function annualBalance(data){
  return serviceMoney(data.liability)-serviceMoney(data.prepaid);
}
function serviceField(key,label,type,value=''){
  if(Array.isArray(type))return sel(key,label,[['','请选择'],...type]);
  if(type==='staff?')return sel(key,label,[['','无遗留事项'],...staff]).replace(' required','');
  if(type==='payroll')return '<label>'+E(label)+'<small>'+E(payrollColumns.join(' | '))+'</small>'+
    '<textarea name="payroll" rows="5" maxlength="200000" required placeholder="001 | 张某 | 5000 | 300 | 150 | 25 | 0">'+E(value)+'</textarea></label>';
  if(type==='amount'||type==='signed')return '<label>'+E(label)+'<input name="'+key+'" type="number" step="0.01" '+
    (type==='amount'?'min="0" ':'')+'value="'+E(value)+'" required></label>';
  return F(key,label,type,'',value);
}
function checkedServiceData(kind,values){
  const data={};
  for(const [key,,type] of serviceTemplates[kind].fields){
    data[key]=values[key]||'';
    if(type==='amount'||type==='signed')serviceMoney(data[key],type==='signed');
  }
  if(kind==='payroll'){
    if(data.payrollMode==='本月无发薪，已核实'){need(!data.payroll,'无发薪时请移除工资明细或更改发薪情况')}
    else readPayroll(data.payroll);
  }
  if(kind==='intake'){
    need(data.mode!=='承接原有账套'||data.lastPeriod,'接手原账须填写最后申报属期');
    need(data.issues==='无'||(staff.includes(data.issueOwner)&&data.issueDue),'有遗留事项时请明确责任人和跟进日期');
  }
  return data;
}

