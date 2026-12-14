import hashlib
import json
import re
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from fee_standard import BANDS, EXTRAS, REVISION, extra_fees

from intake_store import month_ok, now, require
from invoice_jobs import field
from monthly_service import iso_day

class PendingRate(ValueError):
    pass

CENT = Decimal('1')
CHINA = timezone(timedelta(hours=8))


def cents(value, positive=False):
    require(isinstance(value,str) and re.fullmatch(r'\d{1,12}(\.\d{1,2})?',value),'金额须为非负数且最多两位小数')
    result = int(Decimal(value)*100)
    require(not positive or result>0, '金额须大于零')
    return result


def period_number(period):
    return int(period[:4])*12 + int(period[5:7])


class FeeLedger:
    def __init__(self,store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS service_contract(
                    id INTEGER PRIMARY KEY,unit TEXT NOT NULL,code TEXT NOT NULL,signed_from TEXT NOT NULL,
                    template TEXT NOT NULL,category TEXT NOT NULL,zero_fee INTEGER NOT NULL,active_fee INTEGER NOT NULL,
                    discount INTEGER NOT NULL,mode TEXT NOT NULL,forecast INTEGER NOT NULL,expiry TEXT NOT NULL,
                    lead_days INTEGER NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(unit,code));
                CREATE TABLE IF NOT EXISTS contract_tariff(
                    contract INTEGER PRIMARY KEY REFERENCES service_contract, revision TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS service_bill(
                    id INTEGER PRIMARY KEY,contract INTEGER NOT NULL REFERENCES service_contract,period TEXT NOT NULL,
                    due TEXT NOT NULL,amount INTEGER NOT NULL,inputs TEXT NOT NULL,basis TEXT NOT NULL,
                    maker TEXT NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL,reviewer TEXT,review_note TEXT,reviewed TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS service_bill_period ON service_bill(contract,period) WHERE status!='已退回';
                CREATE TABLE IF NOT EXISTS service_payment(
                    id INTEGER PRIMARY KEY,contract INTEGER NOT NULL REFERENCES service_contract,
                    ref TEXT NOT NULL UNIQUE,amount INTEGER NOT NULL,period_from TEXT NOT NULL,period_to TEXT NOT NULL,
                    actor TEXT NOT NULL,at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS payment_channel(payment INTEGER PRIMARY KEY REFERENCES service_payment, channel TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS service_allocation(
                    bill INTEGER NOT NULL REFERENCES service_bill,payment INTEGER NOT NULL REFERENCES service_payment,
                    amount INTEGER NOT NULL CHECK(amount>0),at TEXT NOT NULL,PRIMARY KEY(bill,payment));
            """)

        from operations import Operations
        self.ops = Operations(store)

    def check_role(self,who,*flags):
        if not any(self.store.cfg['staff'][who].get(k) for k in flags):
            raise PermissionError('当前岗位没有办理权限')

    def contract(self,db,who,key):
        r = db.execute('SELECT * FROM service_contract WHERE id=?',(key,)).fetchone()
        require(r and r['unit'] in self.store.permitted_units(who),'合同不在授权范围')
        return r

    def create(self,who,p,raw=None):
        self.check_role(who,'canReview','canUpload')
        scope=field(p,'scope','服务内容、双方责任与签约依据')
        manual=raw is None
        if manual:
            location=field(p,'draftLocation','拟签稿来源或存放线索')
            status='待补拟签稿'
        else:
            name=field(p,'filename','拟签文件名称',180)
            require(raw.startswith(b'%PDF-') and name.lower().endswith('.pdf'),'请附上拟签合同 PDF 供总经理审核')
            digest=hashlib.sha256(raw).hexdigest()
            status='待总经理审批'
        unit=p['unit']
        require(unit in self.store.permitted_units(who),'无权办理该单位')
        code=field(p,'code','合同编号',80)
        start=iso_day(p,'start')
        template,mode=p['template'],p['mode']
        require(template in ('固定计费','标准计费') and mode in ('按月后付','预存抵扣','包期预付'),'合同口径无效')
        zero=cents(p['zero'])
        if template=='固定计费':
            active,category,discount=cents(p['active']),'',10000
        else:
            active,category,discount=0,p['category'],cents(p['discount'],True)
            require(category in BANDS and discount<=10000,'请按签约类别和折扣百分比登记')
        forecast=cents(p['forecast']) if mode=='预存抵扣' else 0
        expiry=iso_day(p,'expiry') if mode=='包期预付' else ''
        days=int(p['leadDays']) if expiry else 0
        require(not expiry or expiry>=start and 0<=days<=365,'请核对包期结束日及提醒天数')
        require(mode!='预存抵扣' or forecast>0,'请填写下一期预计服务费')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            fields=(start,template,category,zero,active,discount,mode,forecast,expiry,days)
            if p.get('contract'):
                key=p['contract']
                r=self.ops.contract_record(db,who,key)
                require(r['status'] in ('已退回','待补拟签稿') and who==r['actor'] and unit==r['unit'],'仅拟定人可修订退回合同或补传本单位拟签稿')
                require(self.contract(db,who,key)['code']==code,'修订须沿用原合同编号')
                if r['status']=='待补拟签稿':
                    require(not manual,'请补传拟签合同 PDF 后提交审批')
                    self.ops.check_contract_version(db,p)
                    action,proof='补传拟签稿并提交',scope
                else:
                    action='手动登记修订' if manual else '修订并重提'
                    proof=field(p,'proof','修订说明')
                db.execute('''UPDATE service_contract SET signed_from=?,template=?,category=?,zero_fee=?,active_fee=?,
                    discount=?,mode=?,forecast=?,expiry=?,lead_days=? WHERE id=?''',(*fields,key))
                db.execute("UPDATE contract_flow SET status=?,scope=? WHERE contract=?",(status,scope,key))
            else:
                require(not db.execute('SELECT 1 FROM service_contract WHERE unit=? AND code=?',(unit,code)).fetchone(),'该单位已登记此合同编号')
                key=db.execute('INSERT INTO service_contract VALUES(NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                               (unit,code,*fields,who,now())).lastrowid
                db.execute("INSERT INTO contract_flow(contract,status,scope) VALUES(?,?,?)",(key,status,scope))
                db.execute('INSERT INTO contract_tariff VALUES(?,?)',(key,REVISION))
                action='手动登记拟签要点' if manual else '拟定并提交'
                proof=scope
            if manual:
                # A previous, rejected PDF cannot serve as the revised draft.
                db.execute('DELETE FROM contract_draft_file WHERE contract=?',(key,))
                proof+=' · 待补拟签稿 · 来源或位置 '+location
            else:
                db.execute('INSERT OR IGNORE INTO originals VALUES(?,?)',(digest,raw))
                db.execute('INSERT OR REPLACE INTO contract_draft_file VALUES(?,?,?)',(key,name,digest))
                proof+=' · '+name+' · SHA256 '+digest
            self.ops.event(db,'合同',key,who,action,proof)
        return {'ok':True}

    def active(self,db,key):
        flow=db.execute('SELECT status FROM contract_flow WHERE contract=?',(key,)).fetchone()
        require(flow is None or flow[0]=='已签归档','须先完成合同审批和签署归档')

    def month_basis(self,db,c,period):
        require(month_ok(period) and period>=c['signed_from'][:7],'请选择合同期内的服务月份')
        included, excluded = [], []
        previous = Decimal(0)
        for row in db.execute("""SELECT period,inputs FROM service_bill WHERE contract=? AND status='已出账'
                                 AND period<? ORDER BY period""",(c['id'],period)):
            data=json.loads(row['inputs'])
            if data['activity']=='零申报':
                excluded.append(row['period'])
            else:
                included.append(row['period'])
                previous=Decimal(data.get('months',len(included)))
        maximum=period_number(period)-period_number(c['signed_from'][:7])+1-len(excluded)
        return {'included':included+[period], 'excluded':excluded, 'suggested':str(min(previous+1,maximum)), 'maximum':maximum}

    def months(self,who,key,period):
        with closing(self.store.connect()) as db:
            return self.month_basis(db,self.contract(db,who,key),period)

    def quote(self,db,c,p):
        current=db.execute('SELECT revision FROM contract_tariff WHERE contract=?',(c['id'],)).fetchone()
        lines=p.get('extras',[])
        require(not lines or current,'该合同请沿用原签约口径')
        extra,summary=extra_fees(lines,cents)
        base,basis=self.recurring(db,c,p,bool(current))
        require(base>=0 or not lines,'代理费累计差额为负，请先核对账款调整')
        return base+extra,basis+(' · 本期另计 '+summary if summary else '')

    def recurring(self,db,c,p,current):
        period=p['period']
        require(month_ok(period) and period>=c['signed_from'][:7],'账期早于合同起算月或格式无效')
        require(p['activity'] in ('零申报','有经营业务'),'请选择业务状态')
        if current and p['activity']=='零申报':
            require(cents(p.get('unbilled','0'))==0 and cents(p.get('sales','0'))==0,'有收入时请按有经营业务核算')
        if p['activity']=='零申报':
            return c['zero_fee'],'签约零申报月费'
        if c['template']=='固定计费':
            return c['active_fee'],'签约有业务月费'
        invoiced=cents(p['sales'])
        unbilled=cents(p.get('unbilled','0')) if current else 0
        sales=invoiced+unbilled
        calendar=self.month_basis(db,c,period)
        months=cents(p.get('months',calendar['suggested']),True)
        require(months<=calendar['maximum']*100,'累计月数包含已单列的零申报月份，或超过合同服务期')
        if months!=cents(calendar['suggested']):
            field(p,'monthReason','调整按档服务月数的理由')
        p['months']=str(Decimal(months)/100)
        p['monthBasis']=calendar
        require(months<=(period_number(period)-period_number(c['signed_from'][:7])+1)*100,'累计按档服务月数超过合同期间')
        bands=BANDS[c['category']]
        annual=next((rate for cap,rate in bands if cap is None or sales<=cap*1000000),None)
        if annual is None and c['category']=='代理记账（一般纳税人）' and (sales-3000000000)%500000000==0:
            annual=42000+(sales-3000000000)//500000000*3000
        manual=current and ((invoiced==0 and unbilled>0) or (annual is None and c['category']=='代理记账（一般纳税人）'))
        if manual:
            if not p.get('rateBasis'):
                raise PendingRate('有未开票收入且无开票，请按合同核定' if invoiced==0 and unbilled else '该累计金额未给出完整档价，请按合同核定')
            annual=Decimal(cents(p['annual']))/100
        require(annual is not None,'该金额涉及附件未明确的档位或不足一整档，请先核实补充约定')
        lower=None
        for cap,rate in bands:
            if cap is None or sales<=cap*1000000:
                break
            lower=cap
        if cap is not None and sales>cap*1000000:
            band='超过 %s 万元，按合同逐档加计'%cap
        elif cap==0:
            band='开票额为零'
        else:
            band=('超过 %s 万元'%lower if lower is not None else '')+('至 %s 万元（含）'%cap if cap is not None else '')
        prev=0
        for older in db.execute("SELECT * FROM service_bill WHERE contract=? AND status='已出账' AND period<?",(c['id'],period)):
            inputs=json.loads(older['inputs'])
            if inputs['activity']=='有经营业务':
                require(months>=cents(inputs['months'],True),'累计按档服务月数不能小于前期')
                prior_extras,_=extra_fees(inputs.get('extras',[]),cents)
                prev+=older['amount']-prior_extras
        if manual:
            band='经办核定年费，合同依据 '+p['rateBasis']
        if current:
            band+=' · 已开票 %.2f 元，未开票收入 %.2f 元'%(invoiced/100,unbilled/100)
        cumulative=int((Decimal(annual)*100*c['discount']*months/Decimal(12000000)).quantize(CENT,rounding=ROUND_HALF_UP))
        return cumulative-prev, band+' · '+('年度档位 %s 元 × 折扣 %s%% ÷ 12 × %s 月；累计应计 %.2f 元，减已出账 %.2f 元'
                                  %(annual,c['discount']/100,p['months'],cumulative/100,prev/100))

    def draft(self,who,p):
        self.check_role(who,'canUpload','canReview','canSupervise')
        due=iso_day(p,'due')
        proof=field(p,'proof','计费依据')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            c=self.contract(db,who,p['contract'])
            self.active(db,c['id'])
            require(not db.execute("""SELECT 1 FROM service_bill WHERE contract=? AND status!='已退回'
                AND (period>=? OR status IN ('待复核','待核定'))""",(c['id'],p['period'])).fetchone(),'已存在待复核草稿或同月及以后账单，请核对账期')
            require('annual' not in p and 'rateBasis' not in p,'核定年费请在待核定账单中办理')
            status='待复核'
            try:
                amount,basis=self.quote(db,c,p)
                require(amount>0 or amount==0 and p.get('extras'),'本期无新增应收或差额为负，请核实费用')
            except PendingRate as error:
                amount,basis,status=0,str(error),'待核定'
            inputs={k:p[k] for k in ('activity','months','sales','monthReason','monthBasis','unbilled','extras') if k in p}
            db.execute("""INSERT INTO service_bill(contract,period,due,amount,inputs,basis,maker,created,status)
                VALUES(?,?,?,?,?,?,?,?,?)""",(c['id'],p['period'],due,amount,json.dumps(inputs,ensure_ascii=False),basis+' · '+proof,who,now(),status))
        return {'amount':None if status=='待核定' else amount,'status':status}

    def determine(self,who,p):
        reason=field(p,'proof','合同核定依据')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            bill=db.execute('SELECT * FROM service_bill WHERE id=?',(p['bill'],)).fetchone()
            require(bill and bill['status']=='待核定' and bill['maker']==who,'仅原经办人可处理待核定账单')
            contract=self.contract(db,who,bill['contract'])
            if p.get('decision')=='撤回':
                db.execute("UPDATE service_bill SET status='已退回',basis=basis||? WHERE id=?",(' · 撤回：'+reason,bill['id']))
                return {'ok':True}
            inputs=json.loads(bill['inputs'])
            inputs.update(annual=p['annual'],rateBasis=reason,determinedBy=who,determinedAt=now())
            amount,basis=self.quote(db,contract,dict(inputs,period=bill['period']))
            require(amount>=0,'累计费额低于已出账金额，请核对是否另办调整')
            db.execute("UPDATE service_bill SET inputs=?,amount=?,basis=?,status='待复核' WHERE id=?",
                       (json.dumps(inputs,ensure_ascii=False),amount,bill['basis']+' · '+basis,bill['id']))
        return {'ok':True}

    def allocate(self,db,key):
        bills=db.execute("""SELECT b.*, b.amount-COALESCE((SELECT SUM(amount) FROM service_allocation WHERE bill=b.id),0)-COALESCE((SELECT SUM(amount) FROM fee_request WHERE bill=b.id AND kind='减免' AND status='已批准'),0) AS left
            FROM service_bill b WHERE contract=? AND status='已出账' ORDER BY due,period,id""",(key,)).fetchall()
        for b in bills:
            left=b['left']
            if not left:continue
            funds=db.execute("""SELECT p.id,p.amount-COALESCE((SELECT SUM(amount) FROM service_allocation WHERE payment=p.id),0) AS left
                FROM service_payment p WHERE contract=? AND period_from<=? AND period_to>=? ORDER BY period_to,id""",(key,b['period'],b['period'])).fetchall()
            for fund in funds:
                amount=min(left,fund['left'])
                if amount:
                    db.execute('INSERT INTO service_allocation VALUES(?,?,?,?)',(b['id'],fund['id'],amount,now()))
                    left-=amount
                if not left:break

    def review(self,who,p):
        self.check_role(who,'canSupervise')
        proof=field(p,'proof','复核依据')
        require(p['decision'] in ('批准','退回'),'请选择复核决定')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            b=db.execute('SELECT * FROM service_bill WHERE id=?',(p['bill'],)).fetchone()
            require(b is not None,'账单不存在')
            contract=self.contract(db,who,b['contract'])
            require(b['status']=='待复核' and b['maker']!=who,'须由另一人复核仍在待审的账单')
            approved=p['decision']=='批准'
            if approved:
                amount,_=self.quote(db,contract,dict(json.loads(b['inputs']),period=b['period']))
                require(amount==b['amount'],'计费依据已变化，请退回草稿重算')
            db.execute('UPDATE service_bill SET status=?,reviewer=?,review_note=?,reviewed=? WHERE id=?',
                       ('已出账' if approved else '已退回',who,proof,now(),b['id']))
            if approved:self.allocate(db,b['contract'])
        return {'ok':True}

    def receive(self,who,p):
        self.check_role(who,'canSupervise')
        channel=p.get('channel','')
        require(channel in ('','银行转账','企微对外收款','其他凭据'),'无效的收款渠道')
        ref=field(p,'ref','到账流水标识',120)
        a=cents(p['amount'],True)
        begin,end=p['from'],p['to']
        require(month_ok(begin) and month_ok(end) and begin<=end,'请核对款项覆盖期间')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            c=self.contract(db,who,p['contract'])
            self.active(db,c['id'])
            r=db.execute('SELECT * FROM service_payment WHERE ref=?',(ref,)).fetchone()
            if r:
                existing=db.execute('SELECT channel FROM payment_channel WHERE payment=?',(r['id'],)).fetchone()
                require(not channel or not existing or channel==existing[0],'同一流水不能变更渠道')
                require((r['contract'],r['amount'],r['period_from'],r['period_to'])==(c['id'],a,begin,end),'此到账流水已登记，请核对')
            else:
                pay=db.execute('INSERT INTO service_payment VALUES(NULL,?,?,?,?,?,?,?)',(c['id'],ref,a,begin,end,who,now())).lastrowid
                if channel:db.execute('INSERT INTO payment_channel VALUES(?,?)',(pay,channel))
                self.allocate(db,c['id'])
        return {'ok':True}

    def ledger(self,who):
        units=self.store.permitted_units(who)
        today=datetime.now(CHINA).date()
        next_month=(today.replace(day=28)+timedelta(days=4)).strftime('%Y-%m')
        accounts=[]
        with closing(self.store.connect()) as db:
            db.execute('BEGIN')
            for raw in db.execute('SELECT * FROM service_contract ORDER BY unit,code'):
                if raw['unit'] not in units:continue
                c=dict(raw)
                version=db.execute('SELECT revision FROM contract_tariff WHERE contract=?',(c['id'],)).fetchone()
                c['tariff']=version[0] if version else ''
                flow=db.execute('SELECT * FROM contract_flow WHERE contract=?',(c['id'],)).fetchone()
                c['flow']=dict(flow) if flow else {'status':'历史已签合同'}
                c['flow']['events']=self.ops.history(db,'合同',c['id'])
                draft=db.execute('SELECT filename FROM contract_draft_file WHERE contract=?',(c['id'],)).fetchone()
                c['draftName']=draft[0] if draft else ''
                onboard=db.execute('SELECT * FROM contract_onboarding WHERE contract=?',(c['id'],)).fetchone()
                c['onboarding']=dict(onboard) if onboard else None
                c['makerName']=self.store.person(c['actor'])
                c['funds']=[dict(r) for r in db.execute("""SELECT p.*,(SELECT channel FROM payment_channel WHERE payment=p.id) AS channel,p.amount-COALESCE(SUM(a.amount),0) AS available
                    FROM service_payment p LEFT JOIN service_allocation a ON a.payment=p.id WHERE contract=? GROUP BY p.id ORDER BY p.id""",(c['id'],))]
                c['bills']=[]
                for r in db.execute('SELECT * FROM service_bill WHERE contract=? ORDER BY period DESC,id DESC',(c['id'],)):
                    b=dict(r)
                    allocations=[dict(a) for a in db.execute("""SELECT p.ref,a.amount,a.at FROM service_allocation a
                          JOIN service_payment p ON p.id=a.payment WHERE a.bill=? ORDER BY a.rowid""",(b['id'],))]
                    b['allocations']=allocations
                    b['requests']=[dict(req,makerName=self.store.person(req['maker']),reviewName=self.store.person(req['reviewer']) if req['reviewer'] else '') for req in db.execute('SELECT * FROM fee_request WHERE bill=? ORDER BY id DESC',(b['id'],))]
                    b['waived']=sum(req['amount'] for req in b['requests'] if req['status']=='已批准' and req['kind']=='减免')
                    b['unpaid']=b['amount']-b['waived']-sum(a['amount'] for a in allocations) if b['status']=='已出账' else 0
                    from operations import calendar_due
                    b['notices']=[dict(n,actorName=self.store.person(n['actor'])) for n in db.execute('SELECT * FROM bill_notice WHERE bill=? ORDER BY id DESC',(b['id'],))]
                    b['upcoming']=calendar_due(b['due'],today,b['unpaid'])
                    b['overdue']=b['unpaid'] if b['due']<today.isoformat() else 0
                    b['makerName']=self.store.person(b['maker'])
                    b['reviewName']=self.store.person(b['reviewer']) if b['reviewer'] else ''
                    c['bills'].append(b)
                c['balance']=sum(f['available'] for f in c['funds'])
                c['nextAvailable']=sum(f['available'] for f in c['funds'] if f['period_from']<=next_month<=f['period_to'])
                c['overdue']=sum(b['overdue'] for b in c['bills'])
                c['unpaid']=sum(b['unpaid'] for b in c['bills'])
                c['renewal']=''
                if c['mode']=='预存抵扣':
                    issued=next((b for b in c['bills'] if b['period']==next_month and b['status']=='已出账'),None)
                    if issued and issued['unpaid'] and not issued['overdue']:
                        c['renewal']='下期已出账，尚需补足 %.2f 元'%(issued['unpaid']/100)
                    elif issued is None and c['nextAvailable']<c['forecast']:
                        c['renewal']='下期预计还需预存 %.2f 元'%((c['forecast']-c['nextAvailable'])/100)
                if c['expiry'] and (date.fromisoformat(c['expiry'])-today).days<=c['lead_days']:
                    c['renewal']=('包期已结束' if c['expiry']<today.isoformat() else '包期即将届满')+' · '+c['expiry']
                if flow and flow['status']!='已签归档':c['renewal']=''
                accounts.append(c)
        return {'today':today.isoformat(),'nextMonth':next_month,'contracts':accounts,'categories':list(BANDS),'extras':EXTRAS}
