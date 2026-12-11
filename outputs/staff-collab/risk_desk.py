"""Shared checks on recorded evidence. Monetary values are integer cents."""
import json
from contextlib import closing
from datetime import date, datetime

from fee_ledger import CHINA, cents
from intake_store import month_ok, now, require
from invoice_jobs import field
from monthly_service import iso_day


FOLLOW_UP = {
    '暂估发票':'请核对尚未到票的金额，与供应商确认补票安排。',
    '涉税交易':'请核对本笔交易的合同、发票、付款及履约资料，补充相应凭据或说明。',
    '财务':'请逐笔比对账簿与对账资料，查明差额原因。',
    '税务':'请核实工资表与参保记录的人员范围及差异原因。',
    '费用':'请核对代理服务费账单和付款记录，确认剩余款项。',
}


def cost_fields(payload, previous):
    result = {}
    for amount, proof, label in (
        ('costInvoice', 'costInvoiceProof', '成本发票'),
        ('payrollCost', 'payrollProof', '工资费用'),
    ):
        if amount in payload:
            value = payload[amount]
            result[amount] = None if value == '' else cents(value)
        else:
            result[amount] = previous.get(amount)
        reference = payload.get(proof, previous.get(proof, ''))
        require(isinstance(reference, str) and len(reference.strip()) <= 500, label+'依据限 500 字')
        result[proof] = reference.strip()
        require(not result[amount] or result[proof], '请填写'+label+'依据或原件归档位置')
    return result


class RiskDesk:
    def __init__(self, store):
        self.store=store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS control_entry(
                    id INTEGER PRIMARY KEY,unit TEXT NOT NULL,period TEXT NOT NULL,title TEXT NOT NULL,
                    data TEXT NOT NULL,version INTEGER NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,
                    UNIQUE(unit,period,title));
                CREATE TABLE IF NOT EXISTS control_entry_version(
                    entry INTEGER NOT NULL REFERENCES control_entry,version INTEGER NOT NULL,data TEXT NOT NULL,
                    actor TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(entry,version));
                CREATE TABLE IF NOT EXISTS control_risk(
                    id INTEGER PRIMARY KEY,unit TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,
                    period TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,
                    first_actor TEXT,UNIQUE(unit,source,kind));
                CREATE TABLE IF NOT EXISTS control_event(
                    id INTEGER PRIMARY KEY,risk INTEGER NOT NULL REFERENCES control_risk,actor TEXT NOT NULL,
                    action TEXT NOT NULL,at TEXT NOT NULL,proof TEXT NOT NULL);
            """)

    def entry(self,who,p):
        unit=p['unit']
        require(unit in self.store.permitted_units(who),'单位不在授权范围')
        period=p['period']
        require(month_ok(period),'请选择业务月份')
        title=field(p,'title','事项名称或业务编号',120)
        data={k:str(p.get(k,'')).strip() for k in ('contract','invoice','fund','delivery','payer','note','basis')}
        require(all(len(v)<=500 for v in data.values()) and data['basis'],'请填写核对依据，每个字段限 500 字')
        for k in ('expected','received','difference'):
            data[k]=cents(p[k])
        require(data['received']<=data['expected'],'到票金额超过应核对金额，请分业务登记')
        data['due']=iso_day(p,'due') if data['expected']>data['received'] else ''
        for k in ('wages','insured'):
            raw=str(p.get(k,'')).strip()
            require(not raw or raw.isascii() and raw.isdecimal() and len(raw)<=7,'人数应为非负整数')
            data[k]=int(raw) if raw else None
        require((data['insured'] is None)==(data['wages'] is None),'人数比对请同时录入两项，未核对可同时留空')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            if p.get('id'):
                r=db.execute('SELECT * FROM control_entry WHERE id=?',(p['id'],)).fetchone()
                require(r and r['unit']==unit and r['period']==period and r['title']==title and r['version']==p.get('version'),'记录已变化，请重开核对')
            else:
                r=None
            data.update(cost_fields(p, json.loads(r['data']) if r else {}))
            raw=json.dumps(data,ensure_ascii=False)
            if r:
                key=r['id']; version=r['version']+1
                db.execute('UPDATE control_entry SET data=?,version=?,actor=?,at=? WHERE id=?',(raw,version,who,now(),key))
            else:
                require(not db.execute('SELECT 1 FROM control_entry WHERE unit=? AND period=? AND title=?',(unit,period,title)).fetchone(),'该单位本月已有同名事项，请更新原记录')
                version=1
                key=db.execute('INSERT INTO control_entry VALUES(NULL,?,?,?,?,?,?,?)',(unit,period,title,raw,version,who,now())).lastrowid
            db.execute('INSERT INTO control_entry_version VALUES(?,?,?,?,?)',(key,version,raw,who,now()))
            self.scan(db,unit)
        return {'id':key,'version':version}

    def event(self,db,key,who,action,proof):
        db.execute('INSERT INTO control_event VALUES(NULL,?,?,?,?,?)',(key,who,action,now(),proof))

    def scan(self,db,unit):
        today=datetime.now(CHINA).date()
        signals={}
        for row in db.execute('SELECT * FROM control_entry WHERE unit=?',(unit,)):
            r=json.loads(row['data'])
            def add(kind,message):
                signals['E'+str(row['id']),kind]=(row['period'],row['title']+' · '+message+' · '+r['basis']+' · 依据版本 '+str(row['version']),message)
            gap=r['expected']-r['received']
            if gap and r['due']<=today.isoformat():add('暂估发票','待补票 %.2f 元，约定日期 %s'%(gap/100,r['due']))
            missing=[label for k,label in [('contract','合同'),('fund','资金'),('delivery','货物或服务履约'),('invoice','发票')] if not r[k]]
            if missing or r['payer']=='第三方付款':add('涉税交易','；'.join((['缺少'+'、'.join(missing)+'依据'] if missing else [])+(['付款方与合同相对方不同'] if r['payer']=='第三方付款' else [])))
            if r['difference']:add('财务','账面与对账依据待核差额 %.2f 元'%(r['difference']/100))
            if r['insured']!=r['wages']:add('税务','工资表 %d 人 / 参保记录 %d 人，请核对人员范围及原因'%(r['wages'],r['insured']))
        for b in db.execute("""SELECT b.id,b.due,b.period,c.code,b.amount-
            COALESCE((SELECT SUM(amount) FROM service_allocation WHERE bill=b.id),0)-
            COALESCE((SELECT SUM(amount) FROM fee_request WHERE bill=b.id AND kind='减免' AND status='已批准'),0) AS unpaid
            FROM service_bill b JOIN service_contract c ON c.id=b.contract WHERE c.unit=? AND b.status='已出账' AND b.due<?""",(unit,today.isoformat())):
            if b['unpaid']>0:
                days=(today-date.fromisoformat(b['due'])).days
                escalate=b['unpaid']>=self.store.cfg.get('feeAlertCents',200000) or days>=self.store.cfg.get('feeAlertDays',30)
                signals['B'+str(b['id']),'费用']=(b['period'],b['code']+' · 未收 %.2f 元 · 到期 %s'%(b['unpaid']/100,b['due'])+(' · 达到预警报告复核条件' if escalate else ' · 待催缴'),
                                                '代理服务费尚有 %.2f 元待结算，约定到期日 %s。'%(b['unpaid']/100,b['due']))
        existing={(r['source'],r['kind']):r for r in db.execute('SELECT * FROM control_risk WHERE unit=?',(unit,))}
        for key,(period,reason,_) in signals.items():
            old=existing.pop(key,None)
            if not old:
                rid=db.execute("INSERT INTO control_risk VALUES(NULL,?,?,?,?,?,'待人工核对',1,NULL)",(unit,*key,period,reason)).lastrowid
            elif old['status']=='已解除' or old['reason']!=reason:
                rid=old['id'];db.execute("UPDATE control_risk SET reason=?,status='待人工核对',first_actor=NULL,version=version+1 WHERE id=?",(reason,rid))
            else:continue
            self.event(db,rid,'系统','系统初筛',reason)
        for old in existing.values():
            if old['status']!='已解除':
                db.execute("UPDATE control_risk SET status='已解除',version=version+1 WHERE id=?",(old['id'],))
                self.event(db,old['id'],'系统','解除','最新记录已不满足该项触发条件')
        return signals

    def monthly_signals(self,db,unit,period):
        signals=self.scan(db,unit)
        rows=db.execute("""SELECT id,source,kind,version,reason FROM control_risk WHERE unit=? AND period=?
                        AND status NOT IN ('已解除','不适用') ORDER BY id""",(unit,period))
        return [dict(id=r['id'],version=r['version'],kind=r['kind'],basis=r['reason'],
                     risk=signals[r['source'],r['kind']][2],advice=FOLLOW_UP[r['kind']]) for r in rows]

    def review(self,who,p):
        proof=field(p,'proof','核对依据、结论或实际交付凭据')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=db.execute('SELECT * FROM control_risk WHERE id=?',(p['id'],)).fetchone()
            require(r and r['unit'] in self.store.permitted_units(who),'记录不在授权范围')
            self.scan(db,r['unit'])
            r=db.execute('SELECT * FROM control_risk WHERE id=?',(r['id'],)).fetchone()
            require(r['version']==p['version'],'依据或处理状态已变化，请刷新')
            action=p['action'];first=r['first_actor'];state=r['status']
            if state=='待人工核对':
                require(action=='提交独立复核','请先人工核对');first=who;after='待独立复核'
            elif state=='待独立复核':
                staff=self.store.cfg['staff'][who]
                require(who!=first and (staff.get('canSupervise') or staff.get('canApprove')),'须由另一位主管或总经理复核')
                require(action in ('出具风险报告','判定不适用','退回补核'),'请选择复核结论')
                after={'出具风险报告':'待告知客户','判定不适用':'不适用','退回补核':'待人工核对'}[action]
            else:
                require((state,action) in [('待告知客户','登记已发送'),('待客户确认','登记客户确认')],'不能重复或跳过当前节点')
                after='待客户确认' if action=='登记已发送' else '已确认'
            db.execute('UPDATE control_risk SET status=?,first_actor=?,version=version+1 WHERE id=?',(after,first,r['id']))
            self.event(db,r['id'],who,action,proof)
        return {'ok':True}

    def scheduled_scan(self):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            for row in db.execute('SELECT unit FROM control_entry UNION SELECT unit FROM control_risk UNION SELECT unit FROM service_contract'):
                self.scan(db,row['unit'])

    def board(self,who,summary=False):
        units=self.store.permitted_units(who)
        entries=[];risks=[]
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            for unit in sorted(units):
                self.scan(db,unit)
                if summary:
                    risks.extend(dict(r) for r in db.execute("SELECT * FROM control_risk WHERE unit=? AND status IN ('待人工核对','待独立复核')",(unit,)))
                    continue
                for r in db.execute('SELECT * FROM control_entry WHERE unit=? ORDER BY id DESC',(unit,)):
                    history=[dict(v,data=json.loads(v['data']),name=self.store.person(v['actor'])) for v in db.execute('SELECT * FROM control_entry_version WHERE entry=? ORDER BY version DESC',(r['id'],))]
                    entries.append(dict(r,data=json.loads(r['data']),history=history))
                for r in db.execute('SELECT * FROM control_risk WHERE unit=? ORDER BY id DESC',(unit,)):
                    history=[dict(v,name=self.store.person(v['actor'])) for v in db.execute('SELECT * FROM control_event WHERE risk=? ORDER BY id',(r['id'],))]
                    risks.append(dict(r,history=history))
        return {'entries':entries,'risks':risks,'amountLimit':self.store.cfg.get('feeAlertCents',200000),'daysLimit':self.store.cfg.get('feeAlertDays',30)}
