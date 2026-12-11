import json
from contextlib import closing
from intake_store import now, require, visible_units
from invoice_jobs import field


class Corrections:
    """Keep the original evidence and move its accounting effect in one transaction."""
    def __init__(self, store, fees):
        self.store, self.fees = store, fees
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS ownership_change(
                    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, record TEXT NOT NULL, source_unit TEXT NOT NULL,
                    target_unit TEXT NOT NULL, details TEXT NOT NULL, maker TEXT NOT NULL, reason TEXT NOT NULL,
                    created TEXT NOT NULL, status TEXT NOT NULL, reviewer TEXT, decision_note TEXT, decided TEXT, reversal TEXT);
                CREATE UNIQUE INDEX IF NOT EXISTS one_open_change ON ownership_change(kind,record) WHERE status='待复核';
            """)

    def visible(self, who, row):
        units=self.store.permitted_units(who)
        if not {row['source_unit'],row['target_unit']} <= units:
            return False
        if row['kind']=='资料':
            room=json.loads(row['details'])['room']
            if room not in self.store.cfg['staff'][who]['groups']:return False
            return {row['source_unit'],row['target_unit']} <= set(visible_units(self.store.cfg,who,room))
        return True

    def list(self, who):
        with closing(self.store.connect()) as db:
            result=[]
            for r in db.execute('SELECT * FROM ownership_change ORDER BY id DESC'):
                if self.visible(who,r):
                    result.append(dict(r,details=json.loads(r['details']),makerName=self.store.person(r['maker']),
                                       reviewName=self.store.person(r['reviewer']) if r['reviewer'] else ''))
            return result

    def request(self, who, p):
        self.fees.check_role(who,'canReview','canSupervise')
        kind=p['kind']
        if kind=='收款':self.fees.check_role(who,'canSupervise')
        reason=field(p,'reason','更正依据')
        record=str(p['record'])
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            if kind=='资料':
                doc=self.store.row(db,record,who)
                require(doc['status']=='已归档','请选择已归档资料')
                source,target=doc['unit'],p['target']
                require(target!=source and target in visible_units(self.store.cfg,who,doc['room']),'请选同群的另一授权单位')
                item=p.get('item')
                dest=db.execute('SELECT * FROM requirements WHERE id=? AND unit=? AND period=?',(item,target,doc['period'])).fetchone()
                require(item is None or dest,'清单项目不属于目标单位及月份')
                old=db.execute('SELECT item FROM coverage WHERE doc=?',(record,)).fetchone()
                data=dict(room=doc['room'],period=doc['period'],name=doc['name'],item=item,itemLabel=dest['label'] if dest else '补充资料',oldItem=old[0] if old else None)
            else:
                require(kind=='收款','更正类型无效')
                pay=db.execute('SELECT * FROM service_payment WHERE id=?',(record,)).fetchone()
                require(pay,'收款记录不存在')
                a=self.fees.contract(db,who,pay['contract'])
                b=self.fees.contract(db,who,p['target'])
                self.fees.active(db,b['id'])
                require(a['id']!=b['id'],'请选另一份合同')
                source,target=a['unit'],b['unit']
                data=dict(sourceContract=a['id'],targetContract=b['id'],sourceCode=a['code'],targetCode=b['code'],name=pay['ref'],amount=pay['amount'],start=pay['period_from'],end=pay['period_to'])
            require(not db.execute("SELECT 1 FROM ownership_change WHERE kind=? AND record=? AND status='待复核'",(kind,record)).fetchone(),'已有更正申请等待复核')
            row=db.execute("""INSERT INTO ownership_change(kind,record,source_unit,target_unit,details,maker,reason,created,status)
                              VALUES(?,?,?,?,?,?,?,?,'待复核')""",(kind,record,source,target,json.dumps(data,ensure_ascii=False),who,reason,now()))
            return {'id':row.lastrowid}

    def review(self,who,p):
        self.fees.check_role(who,'canSupervise')
        decision=p['decision']
        require(decision in ('批准','退回'),'请选择复核决定')
        note=field(p,'note','复核意见')
        with closing(self.store.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=db.execute('SELECT * FROM ownership_change WHERE id=?',(p['id'],)).fetchone()
            require(r and self.visible(who,r),'更正记录不在授权范围')
            require(r['status']=='待复核' and r['maker']!=who,'须由其他员工复核待审记录')
            data=json.loads(r['details'])
            reversed_rows=[]
            if decision=='批准' and r['kind']=='收款':
                old,new=data['sourceContract'],data['targetContract']
                pay=db.execute('SELECT * FROM service_payment WHERE id=? AND contract=?',(r['record'],old)).fetchone()
                require(pay,'流水归属已经变化，请重新核对')
                reversed_rows=[dict(x) for x in db.execute('SELECT a.bill,b.period,a.amount,a.at FROM service_allocation a JOIN service_bill b ON a.bill=b.id WHERE payment=?',(pay['id'],))]
                db.execute('DELETE FROM service_allocation WHERE payment=?',(pay['id'],))
                db.execute('UPDATE service_payment SET contract=? WHERE id=?',(new,pay['id']))
                self.fees.allocate(db,old)
                self.fees.allocate(db,new)
                data['newAllocations']=[dict(x) for x in db.execute(
                    'SELECT a.bill,b.period,a.amount FROM service_allocation a JOIN service_bill b ON b.id=a.bill WHERE a.payment=? ORDER BY a.bill',(pay['id'],))]
            elif decision=='批准':
                doc=self.store.row(db,r['record'],who)
                require(doc['status']=='已归档' and doc['unit']==r['source_unit'] and doc['period']==data['period'],'原归属已变更')
                target=r['target_unit']
                old=db.execute('SELECT item FROM coverage WHERE doc=?',(doc['id'],)).fetchone()
                require((old[0] if old else None)==data['oldItem'],'原清单已变化，请退回并重新申请')
                prior=db.execute("SELECT id FROM documents WHERE hash=? AND unit=? AND period=? AND status='已归档'",(doc['hash'],target,doc['period'])).fetchone()
                if prior:self.store.row(db,prior['id'],who)
                canonical=prior['id'] if prior else doc['id']
                item=data['item']
                if item is not None:
                    require(db.execute('SELECT 1 FROM requirements WHERE id=? AND unit=? AND period=?',(item,target,doc['period'])).fetchone(),'目标清单已变化')
                    existing=db.execute('SELECT item FROM coverage WHERE doc=?',(canonical,)).fetchone() if prior else None
                    require(not existing or existing[0]==item,'目标原件已对应其他项目，请退回核对')
                db.execute('DELETE FROM coverage WHERE doc=?',(doc['id'],))
                self.store.archive(db,doc,target,who,False)
                # Duplicate submissions at the old unit must continue pointing inside that unit.
                old_copies=db.execute("SELECT id FROM documents WHERE origin=? AND unit=? AND period=? AND status='重复交接' ORDER BY received,id",
                                      (doc['id'],r['source_unit'],doc['period'])).fetchall()
                if old_copies:
                    replacement=old_copies[0]['id']
                    db.execute("UPDATE documents SET status='已归档',origin=NULL WHERE id=?",(replacement,))
                    db.execute('UPDATE documents SET origin=? WHERE origin=? AND unit=?',(replacement,doc['id'],r['source_unit']))
                    self.store.event(db,replacement,who,'原归属更正后保留独立交接原件，清单项目待核对')
                if item is not None:
                    db.execute('INSERT OR IGNORE INTO coverage(doc,item) VALUES(?,?)',(canonical,item))
                    self.store.event(db,canonical,who,'核对月度应交项目 · '+data['itemLabel'])
                self.store.event(db,doc['id'],who,'归属更正 · '+self.store.cfg['units'][r['source_unit']]['name']+' → '+self.store.cfg['units'][target]['name']+' · '+r['reason']+' · '+note)
            db.execute('UPDATE ownership_change SET status=?,reviewer=?,decision_note=?,decided=?,reversal=?,details=? WHERE id=?',
                       ('已批准' if decision=='批准' else '已退回',who,note,now(),json.dumps(reversed_rows,ensure_ascii=False),json.dumps(data,ensure_ascii=False),r['id']))
            return {'ok':True}
