from contextlib import closing
from datetime import date, datetime, timezone, timedelta
import json

from intake_store import month_ok, now, require
from invoice_jobs import field
from work_calendar import followup_due


def iso_day(data, key):
    value = field(data, key, '日期', 10)
    require(date.fromisoformat(value).isoformat() == value, '日期格式无效')
    return value


def actual_time(p,key):
    value=datetime.fromisoformat(field(p,key,'实际时间',32))
    zone=timezone(timedelta(hours=8))
    if value.tzinfo is None:value=value.replace(tzinfo=zone)
    require(value<=datetime.now(zone)+timedelta(minutes=2),'实际时间不能晚于现在')
    return value.astimezone(zone).isoformat(timespec='minutes')


class MonthlyService:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS service_month(
                    unit TEXT NOT NULL, period TEXT NOT NULL, owner TEXT NOT NULL, reviewer TEXT NOT NULL,
                    due TEXT NOT NULL, stage TEXT NOT NULL, version INTEGER NOT NULL, delivery TEXT,
                    PRIMARY KEY(unit,period));
                CREATE TABLE IF NOT EXISTS service_delivery(
                    id INTEGER PRIMARY KEY,unit TEXT NOT NULL,period TEXT NOT NULL,kind TEXT NOT NULL,
                    report TEXT NOT NULL,recipient TEXT NOT NULL,sent TEXT NOT NULL,evidence TEXT NOT NULL,
                    report_doc TEXT,proof_doc TEXT,missing TEXT NOT NULL,explanation TEXT NOT NULL,
                    actor TEXT NOT NULL,signer TEXT,ack_time TEXT,ack_proof TEXT,ack_actor TEXT,
                    FOREIGN KEY(unit,period) REFERENCES service_month(unit,period));
                CREATE TABLE IF NOT EXISTS customer_feedback(
                    id INTEGER PRIMARY KEY,unit TEXT,period TEXT, actor TEXT,at TEXT,contact TEXT,proof TEXT,
                    FOREIGN KEY(unit,period) REFERENCES service_month);
                CREATE TABLE IF NOT EXISTS filing_record(
                    unit TEXT,period TEXT,filed TEXT,receipt TEXT,notified TEXT,follow_due TEXT,calendar_exact INTEGER,
                    actor TEXT,PRIMARY KEY(unit,period),FOREIGN KEY(unit,period) REFERENCES service_month);
                CREATE TABLE IF NOT EXISTS service_month_event(
                    unit TEXT NOT NULL, period TEXT NOT NULL, version INTEGER NOT NULL, action TEXT NOT NULL,
                    actor TEXT NOT NULL, at TEXT NOT NULL, proof TEXT NOT NULL,
                    PRIMARY KEY(unit,period,version),
                    FOREIGN KEY(unit,period) REFERENCES service_month(unit,period));
            """)

    def board(self, who, period):
        require(month_ok(period), '服务月份无效')
        people = self.store.cfg['staff']
        data = self.store.overview(who, period)
        with closing(self.store.connect()) as db:
            for unit in data['units']:
                args = (unit['id'], period)
                record = db.execute('SELECT * FROM service_month WHERE unit=? AND period=?', args).fetchone()
                unit['plan'] = None
                if record:
                    plan = dict(record)
                    plan['ownerName'] = self.store.person(plan['owner'])
                    plan['reviewName'] = self.store.person(plan['reviewer'])
                    plan['events'] = [dict(e, name=self.store.person(e['actor'])) for e in db.execute(
                        'SELECT * FROM service_month_event WHERE unit=? AND period=? ORDER BY version', args)]
                    plan['deliveries']=[dict(row,actorName=self.store.person(row['actor'])) for row in db.execute(
                        'SELECT * FROM service_delivery WHERE unit=? AND period=? ORDER BY id',args)]
                    filing=db.execute('SELECT * FROM filing_record WHERE unit=? AND period=?',args).fetchone()
                    plan['filing']=dict(filing) if filing else None
                    plan['feedback']=[dict(f,name=self.store.person(f['actor'])) for f in db.execute('SELECT * FROM customer_feedback WHERE unit=? AND period=? ORDER BY id',args)]
                    plan['reports']=[]
                    for row in db.execute('SELECT id,edition,state,revision,maker,body,reviewer,reviewed,note,published,shipment FROM monthly_report WHERE unit=? AND period=? ORDER BY edition DESC',args):
                        item=dict(row)
                        item.update(makerName=self.store.person(row['maker']),reviewName=self.store.person(row['reviewer']) if row['reviewer'] else '')
                        public=json.loads(item.pop('published') or '{}')
                        item['attachments']=[a['name'] for a in public.get('attachments',[])]
                        item['body']=json.loads(item['body']) if people[who].get('canSupervise') or people[who].get('role')=='主办会计' else {}
                        item['selectedRisk']=public.get('publicRisks',[]);item['selectedAdvice']=public.get('publicAdvice',[])
                        plan['reports'].append(item)
                    unit['plan'] = plan
                unit['assignees'] = {p: people[p]['name'] for p in people if
                    (people[p].get('canReview') or people[p].get('canUpload')) and unit['id'] in self.store.permitted_units(p)}
                unit['reviewers'] = {p: people[p]['name'] for p in people if
                    people[p].get('canSupervise') and unit['id'] in self.store.permitted_units(p)}
        if not people[who].get('canSupervise') and people[who].get('role')!='主办会计':
            data['units'] = [u for u in data['units'] if u['plan'] and who in (u['plan']['owner'], u['plan']['reviewer'])]
            for u in data['units']:
                u['assignees'] = {}
                u['reviewers'] = {}
        return data

    def update(self, who, p):
        unit, period, action = p['unit'], p['period'], p['action']
        require(unit in self.store.permitted_units(who) and month_ok(period), '不在授权单位或月份无效')
        if action=='登记交付' and p.get('kind')=='阶段性交付':action='阶段性资料交接'
        require(action not in ('登记交付','登记签收'),'请从财务成果月报登记审核版本的实际发送')
        proof = '' if action=='阶段性资料交接' else field(p,'proof','办理依据')
        staff = self.store.cfg['staff']
        args = (unit,period)
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            r = db.execute('SELECT * FROM service_month WHERE unit=? AND period=?',args).fetchone()
            require(p.get('version') == (r['version'] if r else 0), '记录已更新，请关闭后重新打开')
            version = p['version'] + 1
            if action in ('安排','改派'):
                if not staff[who].get('canSupervise'):
                    raise PermissionError('仅主管可安排负责人和期限')
                owner, reviewer, due = p['owner'], p['reviewer'], iso_day(p,'due')
                require((action=='安排' and (not r or r['stage']=='待办理')) or
                        (action=='改派' and r and r['stage'] not in ('已签收',)), '该节点不能执行这项安排')
                if r and action=='安排' and (owner,reviewer)!=(r['owner'],r['reviewer']):
                    action='改派'
                if action=='改派':
                    require((owner,reviewer)!=(r['owner'],r['reviewer']),'请选择新的经办或复核人')
                    if r['stage']=='待复核':
                        submitted=db.execute("SELECT actor FROM service_month_event WHERE unit=? AND period=? AND action='提交复核' ORDER BY version DESC LIMIT 1",args).fetchone()
                        require(not submitted or submitted[0]!=reviewer,'不能让本次提交人复核自己的工作')
                    proof += ' · 原经办 '+self.store.person(r['owner'])+' / 原复核 '+self.store.person(r['reviewer'])
                require(owner != reviewer and owner in staff and reviewer in staff, '经办与复核须为不同员工')
                require((staff[owner].get('canReview') or staff[owner].get('canUpload'))
                        and staff[reviewer].get('canSupervise')
                        and unit in self.store.permitted_units(owner) and unit in self.store.permitted_units(reviewer),'请核对岗位及单位权限')
                db.execute("""INSERT INTO service_month VALUES(?,?,?,?,?,'待办理',?,NULL)
                    ON CONFLICT(unit,period) DO UPDATE SET owner=excluded.owner,reviewer=excluded.reviewer,
                    due=excluded.due,version=excluded.version""", (*args,owner,reviewer,due,version))
                proof += ' · 经办 '+self.store.person(owner)+' / 复核 '+self.store.person(reviewer)+' / '+due
            elif action=='阶段性资料交接':
                require(r and r['owner']==who and r['stage']=='待交付','请由当月经办人在申报后登记资料交接')
                manual=p.get('reportDoc')=='manual'
                if manual:
                    doc={'name':field(p,'materialName','资料名称',500),'id':None}
                    place=field(p,'materialPlace','原件位置或交接单编号',500)
                    require(place not in ('无','待补','不详'),'请提供可核对的原件位置或交接单编号')
                else:
                    doc=self.store.row(db,p.get('reportDoc'),who)
                    require(doc['status']=='已归档' and doc['unit']==unit and doc['period']==period,'请选择本单位当月的归档资料')
                recipient=field(p,'recipient','实际接收人',160)
                sent=actual_time(p,'sent')
                evidence=field(p,'evidence','发送凭据或归档位置')
                require(evidence not in ('已发','已发送','已交付','无','已完成'),'请填写可追溯的消息位置')
                explanation=field(p,'explanation','本次资料交接范围')
                if manual:explanation+=' · 手动录入，原件位置或交接单编号 '+place
                missing=[x[0] for x in db.execute('SELECT label FROM requirements r WHERE unit=? AND period=? AND NOT EXISTS(SELECT 1 FROM coverage WHERE item=r.id)',args)]
                db.execute("""INSERT INTO service_delivery(unit,period,kind,report,recipient,sent,evidence,report_doc,missing,explanation,actor)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?)""",(*args,'阶段性交付（手动登记）' if manual else '阶段性交付',doc['name'],recipient,sent,evidence,doc['id'],json.dumps(missing,ensure_ascii=False),explanation,who))
                db.execute('UPDATE service_month SET version=? WHERE unit=? AND period=?',(version,*args))
                proof=doc['name']+' → '+recipient+' · '+sent+' · '+evidence+(' · 手动登记 '+place if manual else '')
            elif action=='登记回访反馈':
                require(r and who in (r['owner'],r['reviewer']) and r['stage'] in ('已交付','已签收'),'请由当月经办或复核人在发送报告后登记反馈')
                contact=field(p,'contact','实际反馈人')
                db.execute('INSERT INTO customer_feedback VALUES(NULL,?,?,?,?,?,?)',(*args,who,now(),contact,proof))
                db.execute('UPDATE service_month SET version=? WHERE unit=? AND period=?',(version,*args))
                proof=contact+' · '+proof
            elif action=='登记申报回执':
                require(r and r['owner']==who and r['stage']=='待申报','仅当月经办人在审核通过后可登记申报回执')
                filed=actual_time(p,'filed')
                receipt=field(p,'receipt','申报回执编号或归档位置')
                due,exact=followup_due(filed,self.store.cfg.get('workCalendar'))
                db.execute('INSERT INTO filing_record VALUES(?,?,?,?,?,?,?,?)',(*args,filed,receipt,proof,due,int(exact),who))
                db.execute("UPDATE service_month SET stage='待交付',version=? WHERE unit=? AND period=?",(version,*args))
                proof+=' · 申报 '+filed+' · 回执 '+receipt+' · 回访期限 '+due
            else:
                transitions = {'提交复核':('待办理','待复核','owner'), '退回':('待复核','待办理','reviewer'),
                               '通过复核':('待复核','待申报','reviewer')}
                require(r and action in transitions, '办理动作无效')
                before, after, role = transitions[action]
                if r[role] != who or (role=='reviewer' and not staff[who].get('canSupervise')):
                    raise PermissionError('该动作由本月指定员工办理')
                require(r['stage']==before,'该节点已变化，请刷新')
                db.execute('UPDATE service_month SET stage=?,version=? WHERE unit=? AND period=?',(after,version,*args))
            db.execute('INSERT INTO service_month_event VALUES(?,?,?,?,?,?,?)',(*args,version,action,who,now(),proof))
        return {'version':version}
