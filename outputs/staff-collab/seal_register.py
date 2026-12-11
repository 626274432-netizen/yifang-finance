"""Custody and use of physical seals, scoped to each service unit."""
import json
import re
from contextlib import closing

from intake_store import now, require
from invoice_jobs import field
from monthly_service import actual_time


def permitted(condition, message):
    if not condition:
        raise PermissionError(message)


class SealRegister:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS seal_asset(
                    id INTEGER PRIMARY KEY, unit TEXT NOT NULL, code TEXT NOT NULL,
                    name TEXT NOT NULL, holder TEXT, pending TEXT, since TEXT NOT NULL,
                    version INTEGER NOT NULL, UNIQUE(unit,code));
                CREATE TABLE IF NOT EXISTS seal_event(
                    id INTEGER PRIMARY KEY, seal INTEGER NOT NULL REFERENCES seal_asset(id),
                    version INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
                    actual TEXT NOT NULL, at TEXT NOT NULL, proof TEXT NOT NULL, details TEXT NOT NULL,
                    UNIQUE(seal,version));
            """)

    def list(self, who):
        units = sorted(self.store.permitted_units(who))
        people = {u:{} for u in units}
        for key, person in self.store.cfg['staff'].items():
            for unit in self.store.permitted_units(key).intersection(units):
                people[unit][key] = person['name']
        with closing(self.store.connect()) as db:
            rows = [dict(r) for unit in units for r in db.execute(
                'SELECT * FROM seal_asset WHERE unit=? ORDER BY code', (unit,))]
        return {'seals': rows, 'people': people}

    def read(self, db, who, key):
        row = db.execute('SELECT * FROM seal_asset WHERE id=?', (key,)).fetchone()
        permitted(row and row['unit'] in self.store.permitted_units(who), '印鉴不在当前账号的服务范围')
        return row

    def history(self, who, key):
        with closing(self.store.connect()) as db:
            self.read(db,who,key)
            return [dict(r, name=self.store.person(r['actor']), details=json.loads(r['details']))
                    for r in db.execute('SELECT * FROM seal_event WHERE seal=? ORDER BY version DESC',(key,))]

    def staff_for(self, p, field_name, unit):
        employee = field(p,field_name,'本单位经办员工',128)
        permitted(employee in self.store.cfg['staff'] and unit in self.store.permitted_units(employee),
                  '所选员工未获该单位授权')
        return employee

    def save(self, who, p):
        action = field(p,'action','办理动作',20)
        proof = field(p,'proof','交接、授权或用印凭据')
        actual = actual_time(p,'actual')
        details = {}
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            if action == '首次接收':
                unit = field(p,'unit','服务单位',128)
                permitted(unit in self.store.permitted_units(who), '服务单位未获授权')
                code = field(p,'code','印鉴编号',80)
                name = field(p,'name','印鉴名称',120)
                details = {'移交人':field(p,'contact','交章人',120), '接收人':self.store.person(who)}
                require(not db.execute('SELECT 1 FROM seal_asset WHERE unit=? AND code=?',(unit,code)).fetchone(),
                        '该单位已有此编号，请打开已有印鉴办理')
                version = 1
                key = db.execute('INSERT INTO seal_asset(unit,code,name,holder,since,version) VALUES(?,?,?,?,?,?)',
                                 (unit,code,name,who,actual,version)).lastrowid
            else:
                row = self.read(db,who,p['id'])
                require(row['version']==p.get('version'), '印鉴记录已更新，请重新打开')
                key, unit, holder, pending, since = (row[k] for k in ('id','unit','holder','pending','since'))
                person = self.store.person
                if action == '登记用印':
                    require(actual>=since, '用印时间早于本次接收印鉴')
                else:
                    latest = db.execute('SELECT MAX(actual) FROM seal_event WHERE seal=?',(key,)).fetchone()[0]
                    require(actual>=latest, '交接时间早于已有的用印或交接记录')
                if pending:
                    if action == '撤回移交':
                        permitted(who==holder,'仅移交人可以撤回')
                    else:
                        require(action in ('确认接收','退回移交'),'请先处理待接收的移交')
                        permitted(who==pending,'请由指定接收人本人确认或退回')
                    details = {'移交人':person(holder), '指定接收人':person(pending)}
                    if action == '确认接收':
                        holder, since = who, actual
                    pending = None
                elif holder is None:
                    require(action=='再次接收','印鉴已归还客户，请先登记再次接收')
                    details = {'移交人':field(p,'contact','交章人',120), '接收人':person(who)}
                    holder, since = who, actual
                else:
                    permitted(who==holder,'请由当前保管人办理')
                    if action == '发起移交':
                        pending = self.staff_for(p,'recipient',unit)
                        require(pending!=who,'请选择另一位接收人')
                        details = {'移交人':person(who),'指定接收人':person(pending),
                                   '移交事由':field(p,'purpose','移交事由')}
                    elif action == '登记用印':
                        user = self.staff_for(p,'usedBy',unit)
                        copies = field(p,'copies','用印份数',6)
                        require(re.fullmatch(r'[1-9][0-9]{0,5}',copies),'用印份数须为正整数')
                        details = {'保管人':person(who),'实际用印人':person(user),
                                   '文件名称或编号':field(p,'document','用印文件名称或编号',200),
                                   '用途':field(p,'purpose','用印事由'),'份数':int(copies)}
                    elif action == '归还客户':
                        details = {'交还人':person(who),'客户领回人':field(p,'contact','客户领回人',120)}
                        holder, since = None, actual
                    else:
                        raise ValueError('该印鉴当前无法办理此操作')
                version = row['version']+1
                db.execute('UPDATE seal_asset SET holder=?,pending=?,since=?,version=? WHERE id=?',
                           (holder,pending,since,version,key))
            db.execute('INSERT INTO seal_event(seal,version,actor,action,actual,at,proof,details) VALUES(?,?,?,?,?,?,?,?)',
                       (key,version,who,action,actual,now(),proof,json.dumps(details,ensure_ascii=False)))
        return {'id':key,'version':version}
