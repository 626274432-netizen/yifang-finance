"""Employee invoice requests. Tax issuance happens in the authorized tax platform."""
import re
import uuid
from contextlib import closing
from decimal import Decimal

from intake_store import now, require, visible_units


STEPS = {
    '补件': (('待核对', '办理中'), '待补资料', 'canReview'),
    '补回': (('待补资料',), '待核对', 'canUpload'),
    '受理': (('待核对',), '办理中', 'canReview'),
    '登票': (('办理中',), '待交付', 'canReview'),
    '交付': (('待交付',), '已发送待签收', 'either'),
    '签收': (('已发送待签收',), '已签收', 'either'),
}


def field(data, key, title, limit=500):
    value = data.get(key)
    require(isinstance(value, str) and 0 < len(value.strip()) <= limit, '请核对' + title)
    return value.strip()


class InvoiceJobs:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS invoice_jobs(
                    id TEXT PRIMARY KEY, room TEXT NOT NULL, unit TEXT NOT NULL,
                    buyer TEXT NOT NULL, amount INTEGER NOT NULL, owner TEXT NOT NULL,
                    creator TEXT NOT NULL, source TEXT NOT NULL, description TEXT NOT NULL,
                    status TEXT NOT NULL, version INTEGER NOT NULL, number TEXT, original TEXT,
                    UNIQUE(unit,number));
                CREATE TABLE IF NOT EXISTS invoice_events(
                    job TEXT NOT NULL REFERENCES invoice_jobs(id), version INTEGER NOT NULL,
                    actor TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL, note TEXT NOT NULL,
                    PRIMARY KEY(job,version));
            """)

    def visible(self, job, who):
        return (job['room'] in self.store.cfg['staff'][who]['groups']
                and job['unit'] in visible_units(self.store.cfg, who, job['room']))

    def role(self, who, permission):
        staff = self.store.cfg['staff'][who]
        ok = (staff.get('canUpload') or staff.get('canReview')) if permission == 'either' else staff.get(permission)
        if not ok:
            raise PermissionError('该岗位没有此项办理权限')

    def list(self, who):
        with closing(self.store.connect()) as db:
            rows = [dict(r) for r in db.execute('SELECT * FROM invoice_jobs ORDER BY rowid DESC') if self.visible(r, who)]
            for r in rows:
                r['ownerName'] = self.store.person(r['owner'])
                r['events'] = [{**dict(e), 'name': self.store.person(e['actor'])} for e in db.execute(
                    'SELECT version,actor,at,action,note FROM invoice_events WHERE job=? ORDER BY version', (r['id'],))]
            return rows

    def create(self, who, p):
        self.role(who, 'either')
        require(self.visible(p, who), '请选择服务群内的授权单位')
        owner = field(p, 'owner', '主办会计', 128)
        require(owner in self.store.cfg['staff'] and self.store.cfg['staff'][owner].get('canReview')
                and self.visible(p, owner), '所选主办会计未负责该群及单位')
        key = str(uuid.UUID(field(p, 'id', '委托编号', 36)))
        amount = field(p, 'amount', '委托含税金额', 15)
        require(re.fullmatch(r'\d{1,11}(\.\d{1,2})?', amount) and Decimal(amount) > 0, '金额须大于零且最多两位小数')
        values = (key, p['room'], p['unit'], field(p, 'buyer', '购买方抬头', 180),
                  int(Decimal(amount)*100), owner, who, field(p, 'source', '委托人及企微沟通依据'),
                  field(p, 'description', '委托事项'))
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT id,room,unit,buyer,amount,owner,creator,source,description FROM invoice_jobs WHERE id=?', (key,)).fetchone()
            if existing:
                require(tuple(existing) == values, '委托编号已使用，请刷新核对')
                return {'id': key}
            db.execute("INSERT INTO invoice_jobs(id,room,unit,buyer,amount,owner,creator,source,description,status,version) VALUES(?,?,?,?,?,?,?,?,?,'待核对',1)", values)
            db.execute('INSERT INTO invoice_events VALUES(?,1,?,?,?,?)', (key, who, now(), '登记委托', values[-2]))
        return {'id': key}

    def step(self, who, p):
        action = field(p, 'action', '办理动作', 8)
        require(action in STEPS, '办理动作无效')
        allowed, status, permission = STEPS[action]
        self.role(who, permission)
        proof = field(p, 'note', '本步实际办理依据')
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            job = db.execute('SELECT * FROM invoice_jobs WHERE id=?', (p['id'],)).fetchone()
            require(job and self.visible(job, who), '工单不在授权范围')
            if permission == 'canReview' and who != job['owner']:
                raise PermissionError('须由本单指定的主办会计办理')
            require(job['version'] == p.get('version') and job['status'] in allowed, '工单已更新，请刷新核对后办理')
            number, original = job['number'], job['original']
            if action == '登票':
                number = field(p, 'number', '税务平台已开具的票号', 64)
                original = field(p, 'original', '正式票据的归档位置', 250)
                require(not db.execute('SELECT 1 FROM invoice_jobs WHERE unit=? AND number=?', (job['unit'],number)).fetchone(), '该单位已登记此票号')
            version = job['version'] + 1
            db.execute('UPDATE invoice_jobs SET status=?,version=?,number=?,original=? WHERE id=?',
                       (status, version, number, original, job['id']))
            db.execute('INSERT INTO invoice_events VALUES(?,?,?,?,?,?)', (job['id'], version, who, now(), action, proof))
        return {'id': job['id'], 'status': status}
