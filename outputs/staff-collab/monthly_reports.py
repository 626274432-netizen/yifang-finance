"""Per-company monthly financial deliverables, with independent publication approval."""
from contextlib import closing
from datetime import datetime
import io
import json
from pathlib import Path
import re
import zipfile

from intake_store import month_ok, now, require
from invoice_jobs import field
from monthly_service import actual_time
from report_files import METRICS, pdf, word


def allow(condition, message):
    if not condition: raise PermissionError(message)


def encode(obj):
    return json.dumps(obj,ensure_ascii=False)


def clean(value, limit):
    require(isinstance(value,str) and len(value)<=limit and not re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f]',value),'输入内容过长或含无效字符')
    return value.strip()


class MonthlyReports:
    def __init__(self, store, risk_desk):
        self.store=store
        self.risk_desk=risk_desk
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS monthly_report(
                    id INTEGER PRIMARY KEY, unit TEXT NOT NULL,period TEXT NOT NULL,edition INTEGER NOT NULL,
                    state TEXT NOT NULL, revision INTEGER NOT NULL, maker TEXT NOT NULL, body TEXT NOT NULL,
                    reviewer TEXT, reviewed TEXT, note TEXT, published TEXT, pdf BLOB,
                    shipment INTEGER UNIQUE REFERENCES service_delivery(id),
                    UNIQUE(unit,period,edition), FOREIGN KEY(unit,period) REFERENCES service_month);
                CREATE TABLE IF NOT EXISTS report_event(id INTEGER PRIMARY KEY,report INTEGER NOT NULL REFERENCES monthly_report,
                    actor TEXT NOT NULL,at TEXT NOT NULL,action TEXT NOT NULL,note TEXT NOT NULL);
            """)

    def scope(self, db, who, unit, period):
        allow(unit in self.store.permitted_units(who) and month_ok(period),'无权访问该单位或月份')
        plan=db.execute('SELECT * FROM service_month WHERE unit=? AND period=?',(unit,period)).fetchone()
        require(plan,'请主管先安排本月工作')
        staff=self.store.cfg['staff'][who]
        allow(staff.get('canSupervise') or staff.get('role')=='主办会计' or who in (plan['owner'],plan['reviewer']),'未分派该单位月度工作')
        return plan,staff

    def discovery(self,who,unit,period):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            _,staff=self.scope(db,who,unit,period)
            allow(staff.get('role')=='主办会计','由主办会计办理月报风险初核')
            return self.risk_desk.monthly_signals(db,unit,period)

    def first_review(self,db,who,p,body,prior):
        current=self.risk_desk.monthly_signals(db,p['unit'],p['period'])
        choices=p.get('riskChecks',[])
        require(isinstance(choices,list) and all(isinstance(c,dict) and type(c.get('id')) is int and type(c.get('version')) is int for c in choices),'风险初核选项无效')
        by_id={c['id']:c for c in choices}
        require(len(by_id)==len(choices) and set(by_id)<={r['id'] for r in current},'风险清单已更新，请刷新识别结果')
        saved={r['id']:r for r in prior.get('riskChecks',[])}
        checks=[]
        for item in current:
            choice=by_id.get(item['id'],{})
            require(not choice or choice['version']==item['version'],'风险依据已更新，请刷新识别结果并重新核对')
            decision=choice.get('decision','待核对')
            require(decision in ('待核对','提请复审','仅内部留痕','本期不适用'),'请选择有效的初核结论')
            check=dict(item,decision=decision,note=clean(choice.get('note',''),500))
            if decision=='提请复审':
                check.update(risk=clean(choice.get('risk',item['risk']),600),advice=clean(choice.get('advice',item['advice']),600))
                require(check['risk'],'请填写提请复审的风险描述')
            if decision!='待核对':
                old=saved.get(item['id'],{})
                same=all(old.get(k)==v for k,v in check.items()) and old.get('checkedBy')==who
                check.update(checkedBy=who,checkedAt=old['checkedAt'] if same else now())
            checks.append(check)
        body['riskChecks']=checks
        for key in ('risk','advice'):
            options=[c[key] for c in checks if c['decision']=='提请复审' and c[key]]
            body[key+'Options']=options+[line.strip() for line in body[key].splitlines() if line.strip()]

    def draft(self, db, unit, period, p, edition):
        filing=db.execute('SELECT filed FROM filing_record WHERE unit=? AND period=?',(unit,period)).fetchone()
        body=dict(company=self.store.cfg['units'][unit]['name'],period=period,edition=edition)
        for key in METRICS:
            value=clean(p.get(key,''),20)
            require(not value or re.fullmatch(r'-?\d{1,14}(\.\d{1,2})?',value),'请按元填写'+METRICS[key]+'，最多两位小数')
            body[key]=value
        for key in ('services','source','followup','risk','advice'):
            body[key]=clean(p.get(key,''),1600)
        body['confirmed']=p.get('confirmed') is True
        body['filed']=filing['filed'] if filing else None
        return body

    @staticmethod
    def complete(body):
        missing=[label for key,label in METRICS.items() if key!='paid' and body[key]=='']
        require(not missing,'请先补齐核心数据：'+'、'.join(missing))
        require(body['source'] and body['services'],'请填写核对过的数据来源和本月完成事项')
        require(body['filed'],'请先登记本月实际申报回执，再提交月报')
        require(body['confirmed'],'请确认核心数据已核对，待补资料不影响报告数字')
        require(all(c['decision']!='待核对' for c in body.get('riskChecks',[])),'请先逐项核对系统识别的风险，再提交主管审核')

    def selection(self, db, who, row, p):
        data=json.loads(row['body'])
        self.complete(data)
        current=self.risk_desk.monthly_signals(db,row['unit'],row['period'])
        live_basis={r['id']:r['basis'] for r in current}
        checked_basis={r['id']:r['basis'] for r in data.get('riskChecks',[])}
        require(live_basis==checked_basis,'本月风险依据已变化或尚未初核，请退回主办会计重新核对')
        for key,out in [('risk','publicRisks'),('advice','publicAdvice')]:
            lines=data.get(key+'Options',data[key].splitlines())
            idx=p.get(key,[])
            require(isinstance(idx,list) and all(type(i) is int and 0<=i<len(lines) and lines[i].strip() for i in idx),'请重新选择报告内容')
            data[out]=[line for i,line in enumerate(lines) if i in idx]
        ids=p.get('files',[])
        require(isinstance(ids,list) and len(ids)<=12 and all(isinstance(i,str) for i in ids) and len(ids)==len(set(ids)),'每份报告最多选择十二个不同附件')
        data['attachments']=[]
        for key in ids:
            doc=self.store.row(db,key,who)
            require(doc['status']=='已归档' and doc['unit']==row['unit'] and doc['period']==row['period'],'附件须为本单位当月已归档原件')
            data['attachments'].append(dict(id=key,name=doc['name'],hash=doc['hash']))
        return data

    def render_review(self,who,p,preview):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            _,staff=self.scope(db,who,p['unit'],p['period'])
            row=db.execute('SELECT * FROM monthly_report WHERE unit=? AND period=? ORDER BY edition DESC LIMIT 1',(p['unit'],p['period'])).fetchone()
            allow(row and staff.get('canSupervise') and row['maker']!=who,'须由另一位主管会计或总经理审核')
            require(row['id']==p.get('id') and row['revision']==p.get('revision') and row['state']=='待审核','待审版本已变化')
            data=self.selection(db,who,row,p)
        return data,pdf(word(data,internal=preview))

    def update(self, who, p, preview=False):
        unit,period,action=p['unit'],p['period'],p['action']
        if preview or action=='审核通过':
            rendered,binary=self.render_review(who,p,preview)
            if preview:return binary
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            plan,staff=self.scope(db,who,unit,period)
            row=db.execute('SELECT id,state,edition,revision,maker,body,unit,period,reviewed FROM monthly_report WHERE unit=? AND period=? ORDER BY edition DESC LIMIT 1',(unit,period)).fetchone()
            require(p.get('id')==(row['id'] if row else None) and p.get('revision')==(row['revision'] if row else 0),'月报已经更新，请重新打开')
            note=''
            if action in ('审核通过','退回补齐'):
                allow(staff.get('canSupervise') and row and row['maker']!=who,'须由另一位主管会计或总经理审核')
                require(row['state']=='待审核','当前版本未在待审核环节')
                key=row['id']
                if action=='退回补齐':
                    note=field(p,'note','退回原因')
                    db.execute("UPDATE monthly_report SET state='已退回',note=?,reviewer=?,revision=revision+1 WHERE id=?",(note,who,key))
                else:
                    published=self.selection(db,who,row,p)
                    require(published==rendered,'核准内容或附件已变化，请重新审核')
                    db.execute("UPDATE monthly_report SET state='已通过',reviewer=?,reviewed=?,published=?,pdf=?,revision=revision+1 WHERE id=?",
                               (who,now(),encode(published),binary,key))
            elif action in ('保存草稿','提交审核'):
                allow(staff.get('role')=='主办会计','由主办会计编制月报')
                require(not row or row['state']!='待审核','待审核版本已锁定')
                editing=row and row['state']=='草稿'
                allow(not editing or row['maker']==who,'由本版编制人继续填写')
                edition=row['edition'] if editing else (row['edition']+1 if row else 1)
                data=self.draft(db,unit,period,p,edition)
                self.first_review(db,who,p,data,json.loads(row['body']) if row and row['maker']==who else {})
                if action=='提交审核':self.complete(data)
                state='待审核' if action=='提交审核' else '草稿'
                if editing:
                    key=row['id']
                    db.execute('UPDATE monthly_report SET body=?,state=?,revision=revision+1 WHERE id=?',(encode(data),state,key))
                else:
                    key=db.execute('INSERT INTO monthly_report(unit,period,edition,state,revision,maker,body) VALUES(?,?,?,?,1,?,?)',
                                   (unit,period,edition,state,who,encode(data))).lastrowid
            elif action=='登记企微发送':
                allow(who==plan['owner'],'由本月指定经办人登记企微发送')
                require(row and row['state']=='已通过','请先完成当前版本的独立审核')
                key=row['id'];sent=actual_time(p,'sent')
                require(datetime.fromisoformat(sent)>=datetime.fromisoformat(row['reviewed']).replace(second=0,microsecond=0),'发送时间不能早于本版审核通过时间')
                recipient=field(p,'recipient','实际收件人或接收群',160)
                proof=field(p,'evidence','企微发送凭据或消息位置')
                require(proof not in ('已发','已发送','已交付','无','已完成'),'请填写可查到的企微消息或凭据位置')
                title=self.store.cfg['units'][unit]['name']+' '+period+' 月度财务成果报告 V'+str(row['edition'])
                missing=[x[0] for x in db.execute('SELECT label FROM requirements r WHERE unit=? AND period=? AND NOT EXISTS(SELECT 1 FROM coverage WHERE item=r.id) ORDER BY id',(unit,period))]
                shipment=db.execute("""INSERT INTO service_delivery(unit,period,kind,report,recipient,sent,evidence,missing,explanation,actor)
                    VALUES(?,?,'正式交付',?,?,?,?,?,?,?)""",(unit,period,title,recipient,sent,proof,encode(missing),'编制人已核对待补事项对列示数字的影响',who)).lastrowid
                summary=f'{title} → {recipient} · {sent} · {proof}'
                db.execute("UPDATE service_month SET stage='已交付',version=version+1,delivery=? WHERE unit=? AND period=?",(summary,unit,period))
                db.execute('INSERT INTO service_month_event VALUES(?,?,?,?,?,?,?)',(unit,period,plan['version']+1,action,who,now(),summary))
                db.execute("UPDATE monthly_report SET state='已发送',shipment=?,revision=revision+1 WHERE id=?",(shipment,key))
            else:raise ValueError('无效的月报操作')
            db.execute('INSERT INTO report_event VALUES(NULL,?,?,?,?,?)',(key,who,now(),action,note))
        return {'id':key}

    def download(self,who,key,kind):
        with closing(self.store.connect()) as db:
            row=db.execute('SELECT * FROM monthly_report WHERE id=?',(key,)).fetchone()
            require(row,'找不到该版报告')
            self.scope(db,who,row['unit'],row['period'])
            data=json.loads(row['published'] or row['body'])
            base=f"{data['company']}_{row['period']}_月度财务成果报告_V{row['edition']}"
            if kind=='word':
                allow(self.store.cfg['staff'][who].get('role')=='主办会计' or self.store.cfg['staff'][who].get('canSupervise'),'内部工作稿仅供编制与审核岗位使用')
                if not row['published']:data.update(publicRisks=data.get('riskOptions',data['risk'].splitlines()),publicAdvice=data.get('adviceOptions',data['advice'].splitlines()))
                return base+'_内部工作稿.docx',word(data,internal=True)
            require(row['published'] and kind in ('pdf','bundle'),'该版报告尚未通过内部审核')
            if kind=='pdf':return base+'.pdf',row['pdf']
            buf=io.BytesIO()
            with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
                z.writestr(base+'.pdf',row['pdf'])
                for i,a in enumerate(data['attachments'],1):
                    d=self.store.row(db,a['id'],who)
                    require(d['unit']==row['unit'] and d['period']==row['period'] and d['hash']==a['hash'] and d['status']=='已归档','附件归属或版本已变，请重新核对')
                    raw=db.execute('SELECT bytes FROM originals WHERE hash=?',(a['hash'],)).fetchone()[0]
                    z.writestr('附件/%02d_%s'%(i,Path(a['name'].replace('\\','/')).name),raw)
            return base+'_含已核准附件.zip',buf.getvalue()
