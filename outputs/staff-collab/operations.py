import hashlib
import json
import uuid
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path

from fee_ledger import CHINA, cents
from intake_store import now, require
from invoice_jobs import field
from monthly_service import iso_day

STEPS = ('确认需求', '核验材料', '登记提交', '登记受理', '登记领证或结果', '登记成果交付', '登记客户签收', '归档全套资料')
KINDS = ('工商注册', '工商变更', '工商注销')


def calendar_due(due, today, unpaid):
    days = (date.fromisoformat(due) - today).days
    return bool(unpaid > 0 and 0 <= days <= 7)


def collection_open(period, today):
    return period + '-25' <= today.isoformat()


class Operations:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS job_submission(token TEXT PRIMARY KEY,creator TEXT NOT NULL,job INTEGER NOT NULL REFERENCES field_job,payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS collection_cycle(unit TEXT, period TEXT, PRIMARY KEY(unit,period));
                CREATE TABLE IF NOT EXISTS field_job(
                    id INTEGER PRIMARY KEY, unit TEXT NOT NULL, kind TEXT NOT NULL, owner TEXT NOT NULL,
                    creator TEXT NOT NULL, due TEXT NOT NULL, subject TEXT NOT NULL, stage INTEGER NOT NULL DEFAULT 0,
                    version INTEGER NOT NULL DEFAULT 1);
                CREATE TABLE IF NOT EXISTS operation_event(
                    id INTEGER PRIMARY KEY, category TEXT NOT NULL, target INTEGER NOT NULL,
                    actor TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, proof TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS operation_target ON operation_event(category,target,id);
                CREATE TABLE IF NOT EXISTS field_message(
                    event INTEGER PRIMARY KEY REFERENCES operation_event,recipient TEXT, sent_by TEXT, sent_at TEXT,
                    sent_proof TEXT, ack_by TEXT, ack_at TEXT, ack_proof TEXT);
                CREATE TABLE IF NOT EXISTS contract_onboarding(
                    contract INTEGER PRIMARY KEY REFERENCES service_contract,room TEXT NOT NULL,contact TEXT NOT NULL,
                    window TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,proof TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS contract_flow(
                    contract INTEGER PRIMARY KEY REFERENCES service_contract, status TEXT NOT NULL,
                    scope TEXT NOT NULL, method TEXT, signed TEXT, filename TEXT, digest TEXT REFERENCES originals(hash), ref TEXT);
                CREATE TABLE IF NOT EXISTS bill_notice(
                    id INTEGER PRIMARY KEY,bill INTEGER NOT NULL REFERENCES service_bill,due TEXT NOT NULL,unpaid INTEGER NOT NULL,
                    phase TEXT NOT NULL,recipient TEXT NOT NULL,channel TEXT NOT NULL,proof TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS contract_draft_file(contract INTEGER PRIMARY KEY REFERENCES service_contract,
                    filename TEXT NOT NULL, digest TEXT NOT NULL REFERENCES originals(hash));
                CREATE TABLE IF NOT EXISTS fee_request(
                    id INTEGER PRIMARY KEY,bill INTEGER NOT NULL REFERENCES service_bill,kind TEXT NOT NULL,
                    amount INTEGER NOT NULL,new_due TEXT NOT NULL,old_due TEXT NOT NULL,maker TEXT NOT NULL,
                    note TEXT NOT NULL,status TEXT NOT NULL,reviewer TEXT,review_note TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS one_pending_fee_change ON fee_request(bill) WHERE status='待总经理审批';
            """)

    def open_collection(self, today):
        period=today.strftime('%Y-%m')
        if not collection_open(period,today):return
        with closing(self.store.connect()) as db,db:
            if db.execute('SELECT count(*) FROM collection_cycle WHERE period=?',(period,)).fetchone()[0]==len(self.store.cfg['units']):return
            db.execute('BEGIN IMMEDIATE')
            for unit in self.store.cfg['units']:
                new=db.execute('INSERT OR IGNORE INTO collection_cycle VALUES(?,?)',(unit,period)).rowcount
                if not new:continue
                rows=db.execute('SELECT label,kind,owner FROM collection_template WHERE unit=? AND first_period<=?',(unit,period))
                for row in rows:
                    if row['owner'] in self.people(unit):
                        db.execute('INSERT OR IGNORE INTO requirements(unit,period,label,kind,owner) VALUES(?,?,?,?,?)',(unit,period,*row))

    def unit(self, who, unit):
        if unit not in self.store.permitted_units(who):
            raise PermissionError('无权办理该单位')

    def people(self, unit):
        return {k:v['name'] for k,v in self.store.cfg['staff'].items()
                if (v.get('canUpload') or v.get('canReview')) and unit in self.store.permitted_units(k)}

    def event(self, db, category, target, who, action, proof):
        db.execute('INSERT INTO operation_event VALUES(NULL,?,?,?,?,?,?)',(category,target,who,now(),action,proof))

    def history(self, db, category, target):
        return [dict(r,name=self.store.person(r['actor'])) for r in db.execute(
            'SELECT id,actor,at,action,proof FROM operation_event WHERE category=? AND target=? ORDER BY id',(category,target))]

    def jobs(self, who):
        staff=self.store.cfg['staff'][who]
        units=self.store.permitted_units(who)
        with closing(self.store.connect()) as db:
            rows=[]
            for r in db.execute('SELECT * FROM field_job ORDER BY id DESC'):
                if r['unit'] not in units or not staff.get('canSupervise') and who not in (r['owner'],r['creator']):continue
                events=self.history(db,'工商',r['id'])
                for e in events:
                    m=db.execute('SELECT * FROM field_message WHERE event=?',(e['id'],)).fetchone()
                    e['message']=dict(m) if m else None
                rows.append(dict(r,ownerName=self.store.person(r['owner']),next=(STEPS[r['stage']] if r['stage']<len(STEPS) else '已归档'),
                                 events=events))
            return dict(jobs=rows,owners={u:self.people(u) for u in units})

    def job(self, who, p):
        unit=p['unit']
        self.unit(who,unit)
        staff=self.store.cfg['staff'][who]
        note=field(p,'proof','办理依据或企微凭据')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            if not p.get('id'):
                token=str(uuid.UUID(p['token']))
                fingerprint=json.dumps({k:p.get(k) for k in ('unit','kind','owner','due','subject','proof')},sort_keys=True)
                previous=db.execute('SELECT * FROM job_submission WHERE token=?',(token,)).fetchone()
                if previous:
                    require(previous['creator']==who and previous['payload']==fingerprint,'请重新打开建单窗口')
                    return {'id':previous['job']}
                kind,owner=p['kind'],p['owner']
                require(kind in KINDS and owner in self.people(unit),'核对业务类型及承办人')
                require(staff.get('canSupervise') or owner==who,'派给其他员工须由主管安排')
                target=db.execute('INSERT INTO field_job(unit,kind,owner,creator,due,subject) VALUES(?,?,?,?,?,?)',
                    (unit,kind,owner,who,iso_day(p,'due'),field(p,'subject','委托事项'))).lastrowid
                db.execute('INSERT INTO job_submission VALUES(?,?,?,?)',(token,who,target,fingerprint))
                action='登记委托'
                note+=' · 经办 '+self.store.person(owner)
            else:
                target=p['id']
                r=db.execute('SELECT * FROM field_job WHERE id=? AND unit=?',(target,unit)).fetchone()
                require(r and r['version']==p['version'] and r['stage']<len(STEPS),'工单已更新或已结束，请刷新')
                action=p['action']
                if action=='改派':
                    require(staff.get('canSupervise'),'仅主管或总经理可改派')
                    owner=p.get('owner')
                    require(owner in self.people(unit) and owner!=r['owner'],'请选择其他授权经办人')
                    db.execute('UPDATE field_job SET owner=?,version=version+1 WHERE id=?',(owner,target))
                    note+=' · '+self.store.person(r['owner'])+' → '+self.store.person(owner)
                else:
                    require(who==r['owner'] and action==STEPS[r['stage']],'仅当前经办人可按顺序推进')
                    db.execute('UPDATE field_job SET stage=stage+1,version=version+1 WHERE id=?',(target,))
            self.event(db,'工商',target,who,action,note)
        return {'id':target}

    def field_message(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            j=db.execute("SELECT j.* FROM operation_event e JOIN field_job j ON j.id=e.target WHERE e.id=? AND e.category='工商'",(p['event'],)).fetchone()
            require(j,'办理节点不存在')
            self.unit(who,j['unit'])
            require(who==j['owner'] or who==j['creator'],'由委托登记人或经办人登记实际客户沟通')
            old=db.execute('SELECT * FROM field_message WHERE event=?',(p['event'],)).fetchone()
            proof=field(p,'proof','企微沟通凭据')
            if p['action']=='登记发送':
                require(not old,'该节点已登记发送')
                db.execute('INSERT INTO field_message(event,recipient,sent_by,sent_at,sent_proof) VALUES(?,?,?,?,?)',
                           (p['event'],field(p,'recipient','接收群或接收人'),who,now(),proof))
            else:
                require(p['action']=='登记客户确认' and old and not old['ack_by'],'请先登记发送，再根据客户实际回复登记确认')
                db.execute('UPDATE field_message SET ack_by=?,ack_at=?,ack_proof=? WHERE event=?',(who,now(),proof,p['event']))
        return {'ok':True}

    def onboard(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            c=self.contract_record(db,who,p['contract'])
            require(c['status']=='已签归档' and self.store.cfg['staff'][who].get('role')=='主管会计','由主管在签署归档后办理入群交接')
            group=p['room']
            require(group in self.store.cfg['staff'][who]['groups'] and c['unit'] in self.store.cfg['groups'][group]['units'],'请选择本单位绑定的服务群')
            require(not db.execute('SELECT 1 FROM contract_onboarding WHERE contract=?',(p['contract'],)).fetchone(),'本合同已登记入群交接')
            contact=field(p,'contact','实际对接人')
            window=field(p,'window','约定响应时效')
            proof=field(p,'proof','企微对接凭据')
            db.execute('INSERT INTO contract_onboarding VALUES(?,?,?,?,?,?,?)',(p['contract'],group,contact,window,who,now(),proof))
            self.event(db,'合同',p['contract'],who,'登记企微入群交接',self.store.cfg['groups'][group]['name']+' · '+contact+' · '+window+' · '+proof)
        return {'ok':True}

    def contract_record(self, db, who, key):
        c=db.execute('SELECT c.unit,c.actor,f.* FROM service_contract c JOIN contract_flow f ON f.contract=c.id WHERE c.id=?',(key,)).fetchone()
        require(c,'合同审批记录不存在')
        self.unit(who,c['unit'])
        return c

    def check_contract_version(self, db, p):
        last=db.execute("SELECT max(id) FROM operation_event WHERE category='合同' AND target=?",(p['contract'],)).fetchone()[0]
        require(last is not None and p.get('version')==last,'合同版本已变化，请刷新后重新核对原件及计费条款')

    def decide_contract(self, who, p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=self.contract_record(db,who,p['contract'])
            action=p['action']
            self.manager(who)
            self.check_contract_version(db,p)
            require(r['status']=='待总经理审批' and who!=r['actor'] and action in ('通过','退回'),'该合同不符合独立审批条件')
            require(db.execute('SELECT 1 FROM contract_draft_file WHERE contract=?',(p['contract'],)).fetchone(),'尚未补齐拟签合同 PDF')
            status='待签署' if action=='通过' else '已退回'
            db.execute('UPDATE contract_flow SET status=? WHERE contract=?',(status,p['contract']))
            self.event(db,'合同',p['contract'],who,action,field(p,'proof','审批或修改说明'))
        return {'ok':True}

    def sign(self,who,p,raw):
        require(self.store.cfg['staff'][who].get('role')=='主管会计','由主管会计归档签署原件')
        method=p['method']
        require(method in ('纸质签署','电子签署'),'请选择一种签署方式')
        signed=iso_day(p,'signed')
        require(signed<=datetime.now(CHINA).date().isoformat(),'签署日期不能晚于今天')
        ref=field(p,'ref','签署记录或纸质原件存放处')
        if raw is not None:
            name=field(p,'filename','文件名',180)
            require(Path(name).name==name and Path(name).suffix.lower() in ('.pdf','.jpg','.jpeg','.png'),'请上传签署版 PDF 或扫描图片')
            require(raw.startswith((b'%PDF-',b'\xff\xd8\xff',b'\x89PNG\r\n\x1a\n')),'文件内容不是 PDF 或扫描图片')
            digest=hashlib.sha256(raw).hexdigest()
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=self.contract_record(db,who,p['contract'])
            if raw is None:
                require(r['status']=='待签署','请在审批通过后登记签署信息，已有记录请直接补传原件')
                self.check_contract_version(db,p)
                db.execute("UPDATE contract_flow SET status='待补签署原件',method=?,signed=?,ref=? WHERE contract=?",
                           (method,signed,ref,p['contract']))
                self.event(db,'合同',p['contract'],who,'手动登记签署信息',method+' · '+signed+' · '+ref+' · 待补签署原件')
                return {'ok':True}
            if r['status']=='已签归档':
                require((r['digest'],r['method'],r['signed'],r['ref'])==(digest,method,signed,ref),'此合同已有归档原件')
                return {'ok':True}
            require(r['status'] in ('待签署','待补签署原件'),'总经理通过后方可签署归档')
            if r['status']=='待补签署原件':
                self.check_contract_version(db,p)
            db.execute('INSERT OR IGNORE INTO originals(hash,bytes) VALUES(?,?)',(digest,raw))
            db.execute("UPDATE contract_flow SET status='已签归档',method=?,signed=?,filename=?,digest=?,ref=? WHERE contract=?",
                       (method,signed,name,digest,ref,p['contract']))
            self.event(db,'合同',p['contract'],who,method+'归档',signed+' · '+name+' · '+ref)
        return {'ok':True}

    def notice(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            b=db.execute('''SELECT b.*,c.unit,b.amount-COALESCE((SELECT SUM(amount) FROM service_allocation WHERE bill=b.id),0)
                        -COALESCE((SELECT SUM(amount) FROM fee_request WHERE bill=b.id AND kind='减免' AND status='已批准'),0) AS unpaid
                        FROM service_bill b JOIN service_contract c ON c.id=b.contract WHERE b.id=?''',(p['bill'],)).fetchone()
            require(b and b['status']=='已出账','账单不存在或未经复核')
            self.unit(who,b['unit'])
            require(b['unpaid']>0 and b['unpaid']==p['unpaid'] and b['due']==p['due'],'账单已更新，请重新生成通知')
            phase='逾期' if b['due']<datetime.now(CHINA).date().isoformat() else '到期'
            recipient=field(p,'recipient','实际接收人')
            channel=field(p,'channel','约定账户及渠道')
            proof=field(p,'proof','实际企微发送凭据')
            if not db.execute('SELECT 1 FROM bill_notice WHERE bill=? AND due=? AND unpaid=? AND phase=? AND proof=?',(b['id'],b['due'],b['unpaid'],phase,proof)).fetchone():
                db.execute('INSERT INTO bill_notice VALUES(NULL,?,?,?,?,?,?,?,?,?)',(b['id'],b['due'],b['unpaid'],phase,recipient,channel,proof,who,now()))
        return {'ok':True}

    def original(self,who,key,draft=False):
        with closing(self.store.connect()) as db:
            r=self.contract_record(db,who,key)
            if draft:r=db.execute('SELECT * FROM contract_draft_file WHERE contract=?',(key,)).fetchone()
            require(r and r['digest'],'尚无合同原件')
            return r['filename'],db.execute('SELECT bytes FROM originals WHERE hash=?',(r['digest'],)).fetchone()[0]

    def manager(self,who):
        if not self.store.cfg['staff'][who].get('canApprove'):
            raise PermissionError('须由总经理审批')

    def fee_change(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            decision=p.get('action')
            if decision:
                self.manager(who)
                r=db.execute('SELECT * FROM fee_request WHERE id=?',(p['id'],)).fetchone()
                require(r and r['status']=='待总经理审批' and r['maker']!=who and decision in ('通过','退回'),'申请不符合独立审批条件')
                key=r['bill']
            else:key=p['bill']
            b=db.execute("""SELECT b.*,c.unit,b.amount-
                COALESCE((SELECT SUM(amount) FROM service_allocation WHERE bill=b.id),0)-
                COALESCE((SELECT SUM(amount) FROM fee_request WHERE bill=b.id AND kind='减免' AND status='已批准'),0) AS unpaid
                FROM service_bill b JOIN service_contract c ON c.id=b.contract WHERE b.id=?""",(key,)).fetchone()
            require(b and b['status']=='已出账','请选择已出账账单')
            self.unit(who,b['unit'])
            proof=field(p,'proof','申请理由或审批意见')
            if decision:
                if decision=='通过':
                    require(b['unpaid']>0 and r['amount']<=b['unpaid'] and r['old_due']==b['due'],'账单余额或到期日已变化，请退回重新申请')
                    if r['kind']=='缓交':db.execute('UPDATE service_bill SET due=? WHERE id=?',(r['new_due'],key))
                db.execute('UPDATE fee_request SET status=?,reviewer=?,review_note=? WHERE id=?',
                           ('已批准' if decision=='通过' else '已退回',who,proof,r['id']))
                target=r['id']
            else:
                require(not self.store.cfg['staff'][who].get('canApprove'),'由服务小组提交申请')
                require(b['unpaid']>0 and p['kind'] in ('减免','缓交'),'请选择尚未结清的账单')
                amount=cents(p['amount'],True) if p['kind']=='减免' else 0
                due=iso_day(p,'due') if p['kind']=='缓交' else ''
                require(amount<=b['unpaid'] and (not due or due>b['due']),'减免超过未收余额或新的到期日无效')
                require(not db.execute("SELECT 1 FROM fee_request WHERE bill=? AND status='待总经理审批'",(key,)).fetchone(),'该账单已有待审申请')
                target=db.execute("INSERT INTO fee_request(bill,kind,amount,new_due,old_due,maker,note,status) VALUES(?,?,?,?,?,?,?,'待总经理审批')",
                                  (key,p['kind'],amount,due,b['due'],who,proof)).lastrowid
            self.event(db,'费用',target,who,decision or '提交申请',proof)
        return {'id':target}

