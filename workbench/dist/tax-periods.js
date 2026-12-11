'use strict';

function parseTaxItems(text, defaultDue) {
  const lines=text.split(/[\n、，,；;]/).map(s=>s.trim()).filter(Boolean);
  need(lines.length,'请列出本期需申报的税种');
  const names=new Set();
  return lines.map(line=>{
    const parts=line.split(/[|｜]/).map(s=>s.trim());
    const name=parts[0], due=parts[1]||defaultDue;
    const calendarDate=new Date(due+'T12:00:00Z');
    need(name&&parts.length<=2&&!names.has(name),'税种名称重复或格式错误');
    need(/^\d{4}-\d{2}-\d{2}$/.test(due)&&!isNaN(calendarDate)&&calendarDate.toISOString().slice(0,10)===due,'请填写有效的申报截止日');
    names.add(name);
    return {id:uid(),name,due};
  });
}

cmd.taxDetails=id=>{
  const month=find('months',id);
  const summary=note(un(month.unit)+' · '+month.period+' · '+monthFlow[month.stage]);
  if(!month.taxItems?.length && (month.filed||month.stage>=4)){
    const legacy=note('历史整期申报记录 · '+(month.taxes||'税种未拆分')+' · '+(month.receipt||'请查历史办理依据'));
    if(month.stage===4)return monthlyReportAction(id);
    return dialog('历史申报记录',summary+legacy+hist(month.trail));
  }
  const editable=month.stage<=3&&!month.taxItems?.some(t=>t.filed);
  const rows=(month.taxItems||[]).map(item=>{
    const label=item.filed?(item.pay||'已申报待缴款核对'):'待申报';
    const record='<b>'+E(item.name)+'</b> · '+E(label)+'<br>'+fmt('期限 '+item.due+(item.filed?' / 申报 '+item.filed+' / 回执 '+item.receipt:''));
    const canWork=month.stage>=3&&(!item.filed||!item.pay||item.pay==='已申报待缴');
    const action=canWork?btn(item.filed?'核对缴款':'登记申报','taxAction',id+'|'+item.id):fmt(item.payProof||'');
    return row(record,action+(item.proofDoc?btn('查看申报原件','file',item.proofDoc):''));
  }).join('');
  dialog('分税种申报与缴款',summary+(rows||note('请先确认本期实际应申报税种和各自的期限。'))+
    (editable?btn('维护本期税种与期限','editTaxes',id):''));
};

cmd.editTaxes=id=>{
  const month=find('months',id);
  need(month.stage<=3&&!month.taxItems?.some(t=>t.filed),'已有申报记录，请核对历史依据');
  const initial=month.taxItems?.map(t=>t.name+' | '+t.due).join('\n')||month.taxes||'';
  dialog('维护本期税种',note('每行一个税种。可以写“增值税 | 年-月-日”；留空日期时使用本期截止日 '+month.deadline+'。')+
    F('taxes','应申报清单','textarea','',initial),'保存税种清单',v=>{
      const items=parseTaxItems(v.taxes,month.deadline);
      act('确认本期税种与申报期限',month.unit,s=>{
        const m=s.months.find(x=>x.id===id);
        m.taxes=items.map(t=>t.name).join('、');
        for(const item of items)item.id=m.taxItems?.find(old=>old.name===item.name)?.id||item.id;
        m.taxItems=items;
      });
  });
};

cmd.taxAction=key=>{
  const [monthId,itemId]=key.split('|');
  const month=find('months',monthId), item=month.taxItems.find(t=>t.id===itemId);
  need(month.stage>=3&&month.stage<=4,'请先完成账务审核或核对本期进度');
  const filing=!item.filed;
  const docs=db.docs.filter(d=>d.unit===month.unit&&d.period===month.period&&(d.data||d.archiveFile)&&!d.origin);
  const form=filing?F('date','实际申报完成日','date','',day())+F('proof','本税种的申报回执号／归档位置')+
    sel('proofDoc','关联当期截图或回执原件',[['','暂未关联'],...docs.map(d=>[d.id,d.name])]).replace(' required',''):
    sel('pay','缴款结果',[['','请选择'],'缴款已确认','无应缴税款','已申报待缴'])+F('proof','缴款或待缴依据');
  dialog(item.name+' · '+(filing?'登记申报':'核对缴款'),note(un(month.unit)+' · '+month.period)+form,'保存本税种结果',v=>{
    if(filing)need(v.date<=day(),'申报日期不能在未来');
    act(item.name+' · '+(filing?'申报完成':v.pay)+' · '+v.proof,month.unit,s=>{
      const m=s.months.find(x=>x.id===monthId), target=m.taxItems.find(t=>t.id===itemId);
      if(filing){need(!v.proofDoc||docs.some(d=>d.id===v.proofDoc),'请选择本单位当期原件');target.filed=v.date;target.receipt=v.proof;target.proofDoc=v.proofDoc}
      else{target.pay=v.pay;target.payProof=v.proof}
      (m.trail??=[]).push(now()+' '+actor+' · '+target.name+' · '+(filing?'申报 '+v.date:v.pay)+' · '+v.proof);
      if(m.taxItems.every(t=>t.filed)){
        m.filed=m.taxItems.map(t=>t.filed).sort().at(-1);
        m.receipt=m.taxItems.map(t=>t.name+' '+t.receipt).join(' / ');
        m.stage=4;
        if(m.taxItems.every(t=>['缴款已确认','无应缴税款'].includes(t.pay))){
          m.stage=5;m.pay=m.taxItems.map(t=>t.name+' '+t.pay).join(' / ');
        }
      }
    });
  });
};

