import json
import re
from contextlib import closing
from pathlib import Path

from fee_ledger import cents
from intake_store import month_ok, now, require
from invoice_jobs import field
from monthly_service import iso_day

TYPES=json.loads(Path(__file__).with_name('service-types.json').read_text())
CLOSE=['登记客户确认办理稿','登记企微交付','登记客户签收']


class Specialty:
    def __init__(self,store):
        self.store=store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS special_job(id INTEGER PRIMARY KEY,unit TEXT NOT NULL,contract INTEGER REFERENCES service_contract,
                    kind TEXT NOT NULL,period TEXT NOT NULL,owner TEXT NOT NULL,reviewer TEXT NOT NULL,due TEXT NOT NULL,basis TEXT NOT NULL,
                    stage INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1,data TEXT NOT NULL DEFAULT '{}', UNIQUE(unit,kind,period));
                CREATE TABLE IF NOT EXISTS special_log(id INTEGER PRIMARY KEY,job INTEGER REFERENCES special_job,
                    actor TEXT NOT NULL,at TEXT NOT NULL,action TEXT NOT NULL,proof TEXT NOT NULL,data TEXT);
            """)

    def steps(self,kind):
        s=TYPES[kind]
        return [s['prep'],'独立复核',CLOSE[0]]+[x[1] for x in s['steps']]+CLOSE[1:]

    def visible(self,r,who):
        return r['unit'] in self.store.permitted_units(who) and (self.store.cfg['staff'][who].get('canSupervise') or who in (r['owner'],r['reviewer']))

    def active_reviewer(self,r,who):
        staff=self.store.cfg['staff']
        if staff.get(r['reviewer'],{}).get('canSupervise'):
            return r['reviewer']
        # An old assignment may refer to a colleague who has changed jobs.
        if who!=r['owner'] and staff[who].get('canSupervise'):
            return who
        return None

    def board(self,who):
        rows=[]
        with closing(self.store.connect()) as db:
            for r in db.execute('SELECT * FROM special_job ORDER BY due,id'):
                if not self.visible(r,who):continue
                steps=self.steps(r['kind'])
                history=[dict(v,name=self.store.person(v['actor'])) for v in db.execute('SELECT actor,at,action,proof,data FROM special_log WHERE job=? ORDER BY id',(r['id'],))]
                rows.append(dict(r,data=json.loads(r['data']),next=steps[r['stage']] if r['stage']<len(steps) else '已签收',history=history,
                                 assignee=self.active_reviewer(r,who) if r['stage']==1 else r['owner'],ownerName=self.store.person(r['owner']),reviewName=self.store.person(r['reviewer'])))
        return {'types':TYPES,'jobs':rows}

    def check(self,kind,p,unit):
        data={}
        for k,label,type_ in TYPES[kind]['fields']:
            v=str(p.get(k,'')).strip()
            optional=isinstance(type_,str) and type_.endswith('?') or type_=='payroll' and p.get('payrollMode')=='本月无发薪，已核实'
            require((optional or v) and len(v)<=(40000 if type_=='payroll' else 1500),'请核对'+label)
            if isinstance(type_,list):require(v in type_,'请选择'+label)
            elif v:
                if type_.startswith('date'):iso_day({k:v},k)
                if type_.startswith('month'):require(month_ok(v),'月份无效')
                if type_ in ('amount','signed'):cents(v[1:] if type_=='signed' and v.startswith('-') else v)
            data[k]=v
        if kind=='intake':
            require(data['mode']!='承接原有账套' or data['lastPeriod'],'请输入原账最后申报属期')
            if data['issues']!='无':
                owner=data['issueOwner']
                require(owner in self.store.cfg['staff'] and unit in self.store.permitted_units(owner) and data['issueDue'],'请填写本单位的遗留事项责任人和跟进日')
        if kind=='payroll':
            if data['payrollMode']=='本月无发薪，已核实':require(not data['payroll'],'无发薪时请清空明细')
            else:
                seen=set();total=0
                for line in data['payroll'].splitlines():
                    if not line.strip():continue
                    row=[c.strip() for c in re.split(r'[\t|｜]',line)]
                    if row[:2]==['人员编号','姓名']:continue
                    require(len(row)==7 and row[0] and row[1] and row[0] not in seen,'请核对工资表格式及重复人员编号')
                    seen.add(row[0]);gross,*other=[cents(n) for n in row[2:]]
                    require(gross>=sum(other),'实发工资不能为负');total+=gross-sum(other)
                require(seen,'请填写工资明细');data['summary']='共 %d 人 · 实发 %.2f 元'%(len(seen),total/100)
        if kind=='income':
            diff=cents(data['liability'])-cents(data['prepaid']);data['summary']=('待补税' if diff>=0 else '待核退抵')+' %.2f 元'%(abs(diff)/100)
        return data

    def save(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            action=p.get('action','创建');proof=field(p,'proof','办理依据');snapshot=None
            if action=='创建':
                unit,kind,period=p['unit'],p['kind'],p['period'];owner,reviewer=p['owner'],p['reviewer']
                require(unit in self.store.permitted_units(who) and kind in TYPES,'单位或业务类型无效')
                require(self.store.cfg['staff'][who].get('canSupervise') or owner==who,'仅主管可以派给他人')
                require(owner!=reviewer and all(x in self.store.cfg['staff'] and unit in self.store.permitted_units(x) for x in (owner,reviewer)),'请指定不同的授权员工')
                require(any(self.store.cfg['staff'][owner].get(k) for k in ('canUpload','canReview')) and self.store.cfg['staff'][reviewer].get('canSupervise') and not self.store.cfg['staff'][reviewer].get('canApprove'),'请指定经办及主管复核人')
                c=db.execute("SELECT c.unit,f.status FROM service_contract c LEFT JOIN contract_flow f ON f.contract=c.id WHERE c.id=?",(p['contract'],)).fetchone()
                require(c and c['unit']==unit and c['status'] in (None,'已签归档'),'请选择本单位已签约合同')
                decision=p.get('scopeDecision')
                require(decision in ('合同已包含','另行书面委托'),'请先核对合同范围或补齐书面委托')
                proof=decision+' · '+proof
                require(month_ok(period) if TYPES[kind]['period']=='month' else re.fullmatch(r'[1-9]\d{3}',period),'属期无效')
                require(not db.execute('SELECT 1 FROM special_job WHERE unit=? AND kind=? AND period=?',(unit,kind,period)).fetchone(),'本单位本期间已有该专项工单')
                key=db.execute('INSERT INTO special_job(unit,contract,kind,period,owner,reviewer,due,basis) VALUES(?,?,?,?,?,?,?,?)',
                               (unit,p['contract'],kind,period,owner,reviewer,iso_day(p,'due'),proof)).lastrowid
            else:
                key=p['id'];r=db.execute('SELECT * FROM special_job WHERE id=?',(key,)).fetchone()
                require(r and self.visible(r,who) and r['version']==p['version'],'无权办理或记录已更新')
                steps=self.steps(r['kind']);i=r['stage']
                require(i<len(steps) and (self.active_reviewer(r,who) if i==1 else r['owner'])==who,'请由当前节点负责人办理')
                if i==1 and who!=r['reviewer']:
                    db.execute('UPDATE special_job SET reviewer=? WHERE id=?',(who,key))
                    db.execute('INSERT INTO special_log VALUES(NULL,?,?,?,?,?,NULL)',(key,who,now(),'接任复核','原复核人岗位已调整 · '+self.store.person(r['reviewer'])))
                require(i!=1 or self.store.cfg['staff'][who].get('canSupervise'),'专项复核须由主管办理')
                require(action==steps[i] or i==1 and action=='退回补正','办理顺序有误')
                if i==0:
                    snapshot=json.dumps(self.check(r['kind'],p.get('fields',{}),r['unit']),ensure_ascii=False)
                db.execute('UPDATE special_job SET data=COALESCE(?,data),stage=?,version=version+1 WHERE id=?',
                           (snapshot,0 if action=='退回补正' else i+1,key))
            db.execute('INSERT INTO special_log VALUES(NULL,?,?,?,?,?,?)',(key,who,now(),action,proof,snapshot))
        return {'id':key}
