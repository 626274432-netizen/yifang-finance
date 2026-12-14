"""A note captures an employee's lead. Only an archived file can cover a requirement."""
import re
import uuid
from contextlib import closing
from decimal import Decimal

from intake_store import month_ok, now, require, visible_units
from invoice_jobs import field


SELECT_NOTES = """
    SELECT m.*, r.label AS itemLabel, d.name AS docName
      FROM manual_intake m
      LEFT JOIN requirements r ON r.id=m.item
      LEFT JOIN documents d ON d.id=m.doc
"""


class ManualIntake:
    def __init__(self, store):
        self.store = store
        with closing(store.connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS manual_intake(
                    id TEXT PRIMARY KEY, actor TEXT NOT NULL, request_id TEXT NOT NULL,
                    room TEXT NOT NULL, period TEXT NOT NULL, hint TEXT NOT NULL,
                    name TEXT NOT NULL, source TEXT NOT NULL, summary TEXT NOT NULL,
                    amount TEXT NOT NULL, reference TEXT NOT NULL, received TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('待确认','待补原件','已补原件','已作废')),
                    unit TEXT, item INTEGER REFERENCES requirements(id),
                    confirmed_by TEXT, confirmed_at TEXT, reason TEXT,
                    doc TEXT UNIQUE REFERENCES documents(id),
                    CHECK ((status='已补原件') = (doc IS NOT NULL)),
                    UNIQUE(actor,request_id)
                );
                CREATE TABLE IF NOT EXISTS manual_event(
                    record TEXT NOT NULL REFERENCES manual_intake(id),
                    at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS manual_by_record ON manual_event(record);
            """)

    def allowed(self, row, who):
        if row['unit']:
            return self.store.allowed(row, who)
        # A suggested company never widens visibility. Unassigned and voided
        # leads are as restricted as an unconfirmed file in a shared group.
        cfg = self.store.cfg
        if row['room'] not in cfg['staff'][who]['groups']:
            return False
        scope = visible_units(cfg, who, row['room'])
        if not scope or (row['hint'] and row['hint'] not in scope):
            return False
        return self.store.allowed(dict(row, status='待确认'), who)

    def fetch(self, db, who, key):
        row = db.execute(SELECT_NOTES + ' WHERE m.id=?', (key,)).fetchone()
        require(row and self.allowed(row, who), '手动登记不存在或不在办理范围')
        return row

    def public(self, db, row, who):
        note = dict(row)
        note.pop('request_id')
        if note['hint'] not in visible_units(self.store.cfg, who, note['room']):
            note['hint'] = ''
        note['company'] = self.store.cfg['units'].get(row['unit'], {}).get('name', '')
        note['senderName'] = self.store.person(row['actor'])
        note['reviewName'] = self.store.person(row['confirmed_by']) if row['confirmed_by'] else ''
        if row['unit'] and row['item'] is None:
            note['itemLabel'] = '补充资料'
        events = db.execute('SELECT at,actor,action FROM manual_event WHERE record=? ORDER BY rowid', (row['id'],))
        note['events'] = [dict(e, actorName=self.store.person(e['actor'])) for e in events]
        return note

    def list(self, who):
        with closing(self.store.connect()) as db:
            return [self.public(db, r, who) for r in db.execute(SELECT_NOTES + ' ORDER BY m.rowid DESC')
                    if self.allowed(r, who)]

    @staticmethod
    def event(db, key, who, action):
        db.execute('INSERT INTO manual_event(record,at,actor,action) VALUES(?,?,?,?)', (key, now(), who, action))

    def save(self, who, p):
        require(isinstance(p, dict), '手动登记格式无效')
        action = p.get('action')
        staff = self.store.cfg['staff'][who]
        with closing(self.store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            if action == 'create':
                if not staff.get('canUpload'):
                    raise PermissionError('请由收件岗位手动登记')
                key = self.create(db, who, p)
            else:
                key = field(p, 'id', '手动登记编号', 32)
                row = self.fetch(db, who, key)
                if action == 'void':
                    if who != row['actor'] and not staff.get('canSupervise'):
                        raise PermissionError('只有登记人或主管可以作废')
                    self.cancel(db, who, row, p)
                else:
                    if not staff.get('canReview') or who == row['actor']:
                        raise PermissionError('请由另一位有复核权限的会计办理')
                    if action == 'confirm':
                        self.confirm(db, who, row, p)
                    elif action == 'link':
                        self.link(db, who, row, p)
                    else:
                        raise ValueError('请选择有效的办理操作')
            return self.public(db, self.fetch(db, who, key), who)

    def create(self, db, who, p):
        room, period = p.get('room'), p.get('period')
        scope = visible_units(self.store.cfg, who, room)
        require(scope and month_ok(period), '请选择授权服务群和有效月份')
        hint = p.get('hint')
        if hint is None:
            hint = ''
        require(hint == '' or hint in scope, '建议单位不属于本群或不在授权范围')
        request = p.get('requestId')
        require(isinstance(request, str) and re.fullmatch(r'[a-zA-Z0-9-]{8,80}', request), '登记编号无效')
        amount = p.get('amount')
        if amount is None:
            amount = ''
        require(isinstance(amount, str), '请核对金额')
        amount = amount.strip()
        if amount:
            require(re.fullmatch(r'[0-9]{1,11}(\.[0-9]{1,2})?', amount), '金额须为非负数，最多 11 位整数和 2 位小数')
            amount = format(Decimal(amount), '.2f')
        data = dict(room=room, period=period, hint=hint, amount=amount, name=field(p, 'name', '资料项目名', 80),
                    source=field(p, 'source', '来源', 40), summary=field(p, 'summary', '内容摘要', 1000),
                    reference=field(p, 'reference', '凭据位置或跟进说明', 300))
        prior = db.execute('SELECT * FROM manual_intake WHERE actor=? AND request_id=?', (who, request)).fetchone()
        if prior:
            require(self.allowed(prior, who) and all(prior[k] == v for k, v in data.items()),
                    '登记编号已使用，请刷新核对')
            return prior['id']
        key = uuid.uuid4().hex
        db.execute("""INSERT INTO manual_intake(id,actor,request_id,received,status,room,period,hint,
                      name,source,summary,amount,reference) VALUES(:id,:actor,:request,:received,'待确认',
                      :room,:period,:hint,:name,:source,:summary,:amount,:reference)""",
                   dict(data, id=key, actor=who, request=request, received=now()))
        self.event(db, key, who, '手动登记 · ' + period + ' · 待确认归属')
        return key

    def confirm(self, db, who, row, p):
        unit, item = p.get('unit'), p.get('item')
        require(unit in visible_units(self.store.cfg, who, row['room']), '确认单位不属于本群或不在授权范围')
        require('item' in p and (item is None or (type(item) is int and 0 < item < 2**63)),
                '请选择应交项目，或明确选择补充资料')
        if row['status'] != '待确认':
            require(row['status'] != '已作废' and row['unit'] == unit and row['item'] == item,
                    '该记录已办理，请刷新核对')
            return
        label = '补充资料'
        if item is not None:
            target = db.execute('SELECT label FROM requirements WHERE id=? AND unit=? AND period=?',
                                (item, unit, row['period'])).fetchone()
            require(target, '应交项目与单位或月份不符')
            label = target['label']
        db.execute("""UPDATE manual_intake SET unit=?,item=?,confirmed_by=?,confirmed_at=?,
                      status='待补原件' WHERE id=?""", (unit, item, who, now(), row['id']))
        self.event(db, row['id'], who, '确认归属 · ' + self.store.cfg['units'][unit]['name'] + ' · ' + label + ' · 待补原件')

    def link(self, db, who, row, p):
        doc = field(p, 'doc', '待关联的原件编号', 32)
        if row['status'] == '已补原件' and doc == row['doc']:
            return
        require(row['status'] == '待补原件', '请先确认归属，仅待补原件的记录可以关联')
        original = self.store.row(db, doc, who)
        require(original['status'] == '已归档' and
                all(original[k] == row[k] for k in ('room', 'unit', 'period')),
                '请选择同群、同单位、同月的已归档原件')
        require(not db.execute('SELECT 1 FROM manual_intake WHERE doc=?', (doc,)).fetchone(),
                '此原件已用于其他手动登记，请刷新核对')
        if row['item'] is not None:
            self.store.match_archived(db, who, original, row['item'])
        db.execute("UPDATE manual_intake SET doc=?,status='已补原件' WHERE id=?", (doc, row['id']))
        self.event(db, row['id'], who, '关联归档原件 · ' + original['name'])
        # A document may later be transferred to another company. Keep private
        # lead content only in the lead's audit log, not in the movable file.
        self.store.event(db, doc, who, '补齐本单位手动登记的原件')

    def detach(self, db, doc, who):
        """Called inside the original's transfer transaction, including deduplication."""
        row = db.execute('SELECT id FROM manual_intake WHERE doc=?', (doc,)).fetchone()
        if row:
            db.execute("UPDATE manual_intake SET doc=NULL,status='待补原件' WHERE id=?", (row['id'],))
            self.event(db, row['id'], who, '原件归属已更正 · 解除关联，待补原件')
            self.store.event(db, doc, who, '解除与原单位手动登记的关联')

    def cancel(self, db, who, row, p):
        reason = field(p, 'reason', '作废原因', 300)
        if row['status'] == '已作废':
            require(row['reason'] == reason, '该记录已作废，请刷新核对')
            return
        require(row['status'] in ('待确认', '待补原件'), '已关联原件的记录不能作废')
        db.execute("UPDATE manual_intake SET reason=?,status='已作废' WHERE id=?", (reason, row['id']))
        self.event(db, row['id'], who, '作废 · ' + reason)
