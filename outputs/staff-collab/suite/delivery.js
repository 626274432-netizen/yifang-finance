'use strict';

const monthsWithDelivery = views.months;
views.months = () => {
 const tasks=getRows('months').filter(m=>m.filed && m.follow && m.stage<6).map(m=>{
   const doc=db.reports.find(r=>r.source===m.id && r.type==='财税说明');
   if(doc && ['已交付','客户已确认'].includes(doc.status))return '';
   const delta=days(m.follow);
   return row(E(un(m.unit)+' · '+m.period)+'<br>'+fmt('实际申报 '+m.filed+' / 说明交付期限 '+m.follow),
     tag(delta>0?'已超 '+delta+' 天':delta===0?'今日到期':'待交付',delta>=0?'warn':'')+' '+(doc?btn('办理文书','report',doc.id):btn('起草说明','followup',m.id)));
 }).join('');
 return monthsWithDelivery()+panel('申报后两个工作日内交付财税说明',tasks||'暂无待交付的财税说明。');
};
const feesWithDelivery = views.fees;
views.fees = () => {
 const tasks=getRows('fees').filter(f=>unpaid(f)>0 && f.noticeDays!=null && f.noticeDays!=='' && days(f.due)<=0)
  .map(f=>({f,start:nextOfficeDate(f.due,-Number(f.noticeDays),f.unit,db.calendar)})).filter(x=>days(x.start)>=0);
 return feesWithDelivery()+panel('到期前缴费提醒',tasks.map(({f,start})=>row(E(un(f.unit)+' · '+f.contract)+'<br>'+fmt('提醒日 '+start+' / 缴费日 '+f.due),money(unpaid(f))+' '+btn('核对缴费通知','notice',f.id))).join('')||'暂无进入合同提前提醒期的未付账单。');
};
