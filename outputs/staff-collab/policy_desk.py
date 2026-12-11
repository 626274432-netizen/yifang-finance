from contextlib import closing
from urllib.parse import urlsplit

from intake_store import now, require
from invoice_jobs import field
from monthly_service import iso_day


class PolicyDesk:
    def __init__(self,store):
        self.store=store
        with closing(store.connect()) as db:
            db.executescript("""
              CREATE TABLE IF NOT EXISTS policy_task(id INTEGER PRIMARY KEY,unit TEXT NOT NULL,name TEXT NOT NULL,
                number TEXT NOT NULL,source TEXT NOT NULL,effective TEXT NOT NULL,scope TEXT NOT NULL,owner TEXT NOT NULL,
                maker TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,UNIQUE(unit,number));
              CREATE TABLE IF NOT EXISTS policy_event(id INTEGER PRIMARY KEY,task INTEGER REFERENCES policy_task,actor TEXT,at TEXT,action TEXT,proof TEXT);
            """)

    def list(self,who):
        units=self.store.permitted_units(who)
        with closing(self.store.connect()) as db:
            return [dict(r,ownerName=self.store.person(r['owner']),history=[dict(e,name=self.store.person(e['actor'])) for e in db.execute('SELECT actor,at,action,proof FROM policy_event WHERE task=? ORDER BY id',(r['id'],))]) for r in db.execute('SELECT * FROM policy_task ORDER BY id DESC') if r['unit'] in units]

    def update(self,who,p):
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            proof=field(p,'proof','变更说明或办理依据')
            action=p.get('action','登记原文')
            if action=='登记原文':
                unit,owner=p['unit'],p['owner']
                require(unit in self.store.permitted_units(who) and owner in self.store.cfg['staff'] and unit in self.store.permitted_units(owner),'请核对单位和责任人')
                number=field(p,'number','文号及版本',120)
                require(not db.execute('SELECT 1 FROM policy_task WHERE unit=? AND number=?',(unit,number)).fetchone(),'此单位已有该文件版本')
                source=field(p,'source','官方原文链接');url=urlsplit(source)
                require(url.scheme=='https' and (url.hostname or '').endswith('.gov.cn') and not url.username,'请填写政府网站 HTTPS 原文链接')
                key=db.execute("INSERT INTO policy_task VALUES(NULL,?,?,?,?,?,?,?,?,'待独立复核',1)",(unit,field(p,'name','文件名称'),number,source,iso_day(p,'effective'),field(p,'scope','适用地区、对象和依据'),owner,who)).lastrowid
            else:
                r=db.execute('SELECT * FROM policy_task WHERE id=?',(p['id'],)).fetchone()
                require(r and r['unit'] in self.store.permitted_units(who) and r['version']==p['version'],'记录已更新或不在授权范围')
                key=r['id']
                if r['status']=='待独立复核':
                    staff=self.store.cfg['staff'][who]
                    require(who!=r['maker'] and (staff.get('canApprove') or staff.get('canSupervise')) and action in ('核准适用','判定不适用'),'由独立主管或总经理核定适用范围')
                    after='待落实' if action=='核准适用' else '不适用'
                else:
                    require(r['status']=='待落实' and r['owner']==who and action=='登记落实结果','由当前责任人登记落实情况')
                    after='已落实'
                db.execute('UPDATE policy_task SET status=?,version=version+1 WHERE id=?',(after,key))
            db.execute('INSERT INTO policy_event VALUES(NULL,?,?,?,?,?)',(key,who,now(),action,proof))
        return {'id':key}
