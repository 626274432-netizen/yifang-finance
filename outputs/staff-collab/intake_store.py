import hashlib
import io
import json
import re
import sqlite3
import subprocess
import tempfile
import unicodedata
import uuid
import zipfile
from xml.etree import ElementTree
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

MAX_BYTES = 20 * 1024 * 1024
DEMO = {
    "units": {"a": {"name": "青禾商贸有限公司", "tax": "QADEMO000000000001"},
              "b": {"name": "青禾咨询有限公司", "tax": "QADEMO000000000002"},
              "c": {"name": "云杉演练有限公司", "tax": "QADEMO000000000003"}},
    "groups": {"qa-shared": {"name": "演练服务群 · 青禾两家单位", "units": ["a","b"]},
               "qa-single": {"name": "演练服务群 · 云杉单一单位", "units": ["c"]}},
    "staff": {
        "lin": {"name": "许会计", "role": "辅助会计", "canUpload": True},
        "chen": {"name": "宋会计", "role": "主办会计", "canReview": True},
        "zhou": {"name": "顾会计", "role": "主管会计", "canReview": True, "canSupervise": True},
        "liu": {"name": "陆经理", "role": "总经理", "canApprove": True, "canSupervise": True}
    }
}

for person in DEMO['staff'].values():
    person['groups'] = list(DEMO['groups'])

def require(test, message):
    if not test:
        raise ValueError(message)

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")

def normalize(value):
    return ''.join(unicodedata.normalize('NFKC', value).upper().split())

def month_ok(value):
    return isinstance(value,str) and re.fullmatch(r'[1-9]\d{3}-(0[1-9]|1[0-2])',value)

def text_from(name, raw, ocr):
    ext = Path(name).suffix.lower()
    if ext in {'.docx','.xlsx'}:
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as book:
                parts=['word/document.xml'] if ext=='.docx' else [
                    p for p in book.namelist() if p=='xl/sharedStrings.xml' or re.fullmatch(r'xl/worksheets/sheet[0-9]+\.xml',p)]
                terms=[]
                budget=4*1024*1024
                for part in parts:
                    size=book.getinfo(part).file_size
                    if size>budget:break
                    budget-=size
                    content=book.read(part)
                    if b'<!DOCTYPE' in content.upper():return ''
                    root=ElementTree.fromstring(content)
                    terms.extend(node.text for node in root.iter() if node.tag.rsplit('}',1)[-1]=='t' and node.text)
                return '\n'.join(terms)[:30000]
        except (OSError,KeyError,ValueError,RuntimeError,zipfile.BadZipFile,ElementTree.ParseError):
            return ''
    if ext in {'.txt','.csv','.xml','.json'}:
        for enc in ('utf-8-sig','gb18030'):
            try:
                return raw[:120000].decode(enc)[:30000]
            except UnicodeDecodeError:
                continue
    if ext in {'.pdf','.png','.jpeg','.jpg','.tif','.tiff','.heic','.bmp'} and ocr.is_file():
        try:
            with tempfile.NamedTemporaryFile(suffix=ext) as f:
                f.write(raw)
                f.flush()
                result=subprocess.run([str(ocr),f.name],capture_output=True,timeout=30)
                if not result.returncode:
                    return result.stdout.decode(errors="replace")[:30000]
        except (OSError,subprocess.TimeoutExpired):
            pass
    return ''

def classify(name, text):
    for kind, terms in [('发票',('发票','发票号码')),('合同',('合同','协议')),('银行回单',('银行回单','电子回单')),
                        ('对账单',('对账单','账户明细')),('入库单',('入库单',)),('验收单',('验收单',))]:
        if any(k in name+' '+text for k in terms):
            return kind
    return '其他资料'

def visible_units(cfg, employee, group):
    person=cfg['staff'][employee]
    require(group in person['groups'] and group in cfg['groups'],'无权办理此服务群')
    return [u for u in cfg['groups'][group]['units'] if u in person.get('units',cfg['units'])]

class Store:
    def __init__(self, directory, cfg, ocr, seed_demo=False):
        self.cfg=cfg
        self.ocr=ocr
        directory.mkdir(mode=0o700,parents=True,exist_ok=True)
        self.path=directory/'intake.sqlite'
        with closing(self.connect()) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS originals(hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS documents(
                    id TEXT PRIMARY KEY, request_id TEXT NOT NULL, actor TEXT NOT NULL,
                    room TEXT NOT NULL, period TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL,
                    message_time INTEGER, received TEXT NOT NULL, hash TEXT NOT NULL REFERENCES originals(hash),
                    size INTEGER NOT NULL, kind TEXT NOT NULL, excerpt TEXT NOT NULL, hints TEXT NOT NULL,
                    reason TEXT NOT NULL, status TEXT NOT NULL, unit TEXT, origin TEXT, confirmed_by TEXT, confirmed_at TEXT,
                    UNIQUE(actor,request_id));
                CREATE UNIQUE INDEX IF NOT EXISTS archive_once ON documents(unit,period,hash) WHERE status='已归档';
                CREATE TABLE IF NOT EXISTS events(doc TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS events_by_doc ON events(doc);
                CREATE TABLE IF NOT EXISTS collection_template(
                    unit TEXT NOT NULL,label TEXT NOT NULL,kind TEXT NOT NULL,owner TEXT NOT NULL,first_period TEXT NOT NULL,
                    PRIMARY KEY(unit,label));
                CREATE TABLE IF NOT EXISTS requirements(
                    id INTEGER PRIMARY KEY, unit TEXT NOT NULL, period TEXT NOT NULL, label TEXT NOT NULL,
                    kind TEXT NOT NULL, owner TEXT NOT NULL, UNIQUE(unit,period,label));
                CREATE TABLE IF NOT EXISTS coverage(
                    doc TEXT PRIMARY KEY REFERENCES documents(id), item INTEGER NOT NULL REFERENCES requirements(id));
            """)
            if 'submitted_period' not in {r['name'] for r in db.execute('PRAGMA table_info(documents)')}:
                with db:
                    db.execute('ALTER TABLE documents ADD COLUMN submitted_period TEXT')
                    db.execute('UPDATE documents SET submitted_period=period')
            if cfg is DEMO or seed_demo:
                period=datetime.now().strftime('%Y-%m')
                with db:
                    db.executemany('INSERT OR IGNORE INTO requirements(unit,period,label,kind,owner) VALUES(?,?,?,?,?)',
                        [(unit,period,label,kind,'lin') for unit,label,kind in [
                          ('a','销售发票','发票'),('a','基本户对账单','对账单'),('a','采购合同','合同'),
                          ('b','服务合同','合同'),('b','银行回单','银行回单')]])
        from manual_receipts import ManualIntake
        self.manual=ManualIntake(self)
    def connect(self):
        db=sqlite3.connect(self.path,timeout=15)
        db.row_factory=sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        return db
    def allowed(self,row,employee):
        person=self.cfg['staff'][employee]
        if row['room'] not in person['groups']:
            return False
        if row['status']=='待确认':
            room=row['room']
            reviews_whole_group=(person.get('canReview') or person.get('canSupervise')) and set(visible_units(self.cfg,employee,room))==set(self.cfg['groups'][room]['units'])
            return row['actor']==employee or reviews_whole_group
        return row['unit'] in visible_units(self.cfg,employee,row['room'])
    def row(self,db,id,employee):
        r=db.execute('SELECT * FROM documents WHERE id=?',(id,)).fetchone()
        require(r is not None and self.allowed(r,employee),'此记录不存在或不在办理范围')
        return r
    def public(self,r):
        d=dict(r)
        d['hints']=json.loads(d['hints'])
        d['company']=self.cfg['units'].get(d['unit'],{}).get('name','')
        d['senderName']=self.person(d['actor'])
        d['reviewName']=self.person(d['confirmed_by']) if d['confirmed_by'] else ''
        return d
    def person(self,identity):
        return self.cfg['staff'].get(identity,{}).get('name',identity)
    def permitted_units(self,employee):
        return {u for g in self.cfg['staff'][employee]['groups'] for u in visible_units(self.cfg,employee,g)}
    def checklist(self,employee,period):
        require(month_ok(period),'请选择有效月份')
        units=self.permitted_units(employee)
        with closing(self.connect()) as db:
            return [dict(r) for r in db.execute('SELECT r.*, EXISTS(SELECT 1 FROM collection_template t WHERE r.unit=t.unit AND r.label=t.label) AS recurring FROM requirements r WHERE period=? ORDER BY id',(period,)) if r['unit'] in units]
    def add_item(self,employee,unit,period,label,kind,owner,recurring=False):
        if not self.cfg['staff'][employee].get('canSupervise'):raise PermissionError('仅主管可以维护应交清单')
        require(unit in self.permitted_units(employee) and month_ok(period),'请选择授权单位和月份')
        require(owner in self.cfg['staff'] and self.cfg['staff'][owner].get('canUpload') and unit in self.permitted_units(owner),'请选择该单位的收件负责人')
        require(isinstance(label,str) and 0<len(label.strip())<=80,'项目名称应为 1 至 80 字')
        require(kind in ('发票','对账单','合同','银行回单','入库单','验收单','其他资料'),'资料类型无效')
        with closing(self.connect()) as db,db:
            try:db.execute('INSERT INTO requirements(unit,period,label,kind,owner) VALUES(?,?,?,?,?)',(unit,period,label.strip(),kind,owner))
            except sqlite3.IntegrityError:raise ValueError('本单位当月已有同名项目')
            if recurring is True:
                db.execute('INSERT OR REPLACE INTO collection_template VALUES(?,?,?,?,?)',(unit,label.strip(),kind,owner,period))
        return {'ok':True}
    def recurring(self,who,key,enabled):
        require(isinstance(enabled,bool),'请选择是否每月收取')
        if not self.cfg['staff'][who].get('canSupervise'):raise PermissionError('由主管维护固定收票项目')
        with closing(self.connect()) as db,db:
            item=db.execute('SELECT * FROM requirements WHERE id=?',(key,)).fetchone()
            require(item and item['unit'] in self.permitted_units(who),'项目不在本组范围')
            if enabled:db.execute('INSERT OR REPLACE INTO collection_template VALUES(?,?,?,?,?)',(item['unit'],item['label'],item['kind'],item['owner'],item['period']))
            else:db.execute('DELETE FROM collection_template WHERE unit=? AND label=?',(item['unit'],item['label']))
        return {'ok':True}

    def overview(self,employee,period):
        items=self.checklist(employee,period)
        units=self.permitted_units(employee)
        results={u:{'id':u,'name':self.cfg['units'][u]['name'],'items':[],'files':[]} for u in self.cfg['units'] if u in units}
        by_item={}
        for raw in items:
            item=dict(raw,ownerName=self.person(raw['owner']),files=[])
            results[item['unit']]['items'].append(item)
            by_item[item['id']]=item
        pending={}
        with closing(self.connect()) as db:
            for row in db.execute("""SELECT d.*, c.item, e.at AS checked_at, e.actor AS checked_by FROM documents d LEFT JOIN coverage c ON c.doc=d.id
                                     LEFT JOIN events e ON e.rowid=(SELECT MAX(rowid) FROM events WHERE doc=d.id AND action LIKE '核对月度应交项目 · %')
                                     WHERE d.period=? ORDER BY d.rowid DESC""",(period,)):
                if not self.allowed(row,employee):continue
                if row['status']=='待确认':
                    pending[row['room']]=pending.get(row['room'],0)+1
                elif row['status']=='已归档':
                    entry={k:row[k] for k in ('id','name','received','confirmed_at')}
                    entry.update(sender=self.person(row['actor']),reviewer=self.person(row['confirmed_by']) if row['confirmed_by'] else '系统自动归档')
                    entry.update(checkedBy=self.person(row['checked_by']),checkedAt=row['checked_at'])
                    results[row['unit']]['files'].append(entry)
                    if row['item'] in by_item:by_item[row['item']]['files'].append(entry)
        return {'units':list(results.values()),'pending':pending}
    def list(self,employee):
        with closing(self.connect()) as db:
            return [self.public(r) for r in db.execute('SELECT d.*, r.label AS itemLabel FROM documents d LEFT JOIN coverage c ON d.id=c.doc LEFT JOIN requirements r ON c.item=r.id ORDER BY d.rowid DESC') if self.allowed(r,employee)]
    def detail(self,id,employee):
        with closing(self.connect()) as db:
            row=self.public(self.row(db,id,employee))
            row['events']=[dict(x,actorName=self.person(x['actor'])) for x in db.execute('SELECT at,actor,action FROM events WHERE doc=? ORDER BY rowid',(id,))]
            return row
    def original(self,id,employee):
        with closing(self.connect()) as db:
            r=self.row(db,id,employee)
            return r['name'],db.execute('SELECT bytes FROM originals WHERE hash=?',(r['hash'],)).fetchone()[0]
    def event(self,db,id,actor,action):
        db.execute('INSERT INTO events VALUES(?,?,?,?)',(id,now(),actor,action))
    def archive(self,db,r,unit,actor,automatic):
        if r['unit'] and r['unit']!=unit:
            self.manual.detach(db,r['id'],actor)
        prior=db.execute("SELECT id FROM documents WHERE hash=? AND period=? AND unit=? AND status='已归档'",(r['hash'],r['period'],unit)).fetchone()
        status='重复交接' if prior else '已归档'
        db.execute('UPDATE documents SET unit=?,status=?,origin=?,confirmed_by=?,confirmed_at=? WHERE id=?',
                   (unit,status,prior[0] if prior else None,None if automatic else actor,now(),r['id']))
        self.event(db,r['id'],actor,('自动归档' if automatic else '会计确认归属')+' · '+self.cfg['units'][unit]['name']+' · '+r['period']+' · '+status)
    def match_item(self,employee,id,item):
        if not self.cfg['staff'][employee].get('canReview'):raise PermissionError('请由主办会计核对应交项目')
        with closing(self.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            row=self.row(db,id,employee)
            self.match_archived(db,employee,row,item)
            return {'ok':True}
    def match_archived(self,db,employee,row,item):
        """Bind a real archived document to an item in the caller's transaction."""
        require(row['status']=='已归档','仅已归档的原件可以核对应交项目')
        target=db.execute('SELECT label FROM requirements WHERE id=? AND unit=? AND period=?',
                          (item,row['unit'],row['period'])).fetchone()
        require(target,'应交项目与单位或月份不符')
        saved=db.execute('SELECT item FROM coverage WHERE doc=?',(row['id'],)).fetchone()
        if saved:
            require(saved[0]==item,'此文件已核对其他应交项目，请刷新')
        else:
            db.execute('INSERT INTO coverage(doc,item) VALUES(?,?)',(row['id'],item))
            self.event(db,row['id'],employee,'核对月度应交项目 · '+target[0])
    def receive(self,employee,meta,raw):
        if not self.cfg['staff'][employee].get('canUpload'):raise PermissionError('仅收件岗位可提交资料')
        group,period,name,request_id,source=[meta.get(k) for k in ('room','period','name','requestId','source')]
        permitted=visible_units(self.cfg,employee,group)
        require(permitted and month_ok(period),'请确认服务群及资料所属月份')
        require(isinstance(name,str) and len(name)<=240 and name.strip() and not re.search(r'[/\\\x00-\x1f]',name),'文件名无效')
        require(isinstance(request_id,str) and re.fullmatch(r'[a-zA-Z0-9-]{8,80}',request_id),'导入编号无效')
        require(source in ('企微员工选件','本机上传','虚构样例'),'选件来源无效')
        require(0<len(raw)<=MAX_BYTES,'每份资料须非空且不超过 20 MiB')
        stamp=meta.get('messageTime')
        require(stamp is None or (source=='企微员工选件' and type(stamp) is int and 0<stamp<10**11),'文件时间无效')
        digest=hashlib.sha256(raw).hexdigest()
        def previous(db):
            row=db.execute('SELECT * FROM documents WHERE actor=? AND request_id=?',(employee,request_id)).fetchone()
            if row:
                require(self.allowed(row,employee),'该记录已转入其他办理范围')
                require(all(row[k]==v for k,v in [('hash',digest),('name',name),('room',group),('submitted_period',period),('source',source),('message_time',stamp)]),'导入编号冲突，请重新选件')
                return self.public(row)
        with closing(self.connect()) as db:
            old=previous(db)
            if old:return old
        body=text_from(name,raw,self.ocr)
        body_key=normalize(body)
        combined=normalize(name)+' '+body_key
        def matches(u,field):
            return any(normalize(v) in field for v in (u['name'],u.get('tax')) if v)
        hits=[i for i,u in self.cfg['units'].items() if matches(u,combined)]
        hints=[i for i in hits if i in permitted]
        outside=any(i not in permitted for i in hits)
        unique=len(hits)==1 and not outside
        single=len(self.cfg['groups'][group]['units'])==1
        auto=single and unique and matches(self.cfg['units'][hits[0]],body_key)
        if outside:reason='含当前办理范围以外的主体线索，请核对服务群及原件。'
        elif len(hints)>1:reason='文件含多个主体线索，请查看原件并确认。'
        elif not hints:reason='未识别到本群企业的抬头或税号，请核对原件。'
        elif not single:reason='同群服务多家单位，请会计逐份确认。'
        elif not auto:reason='仅文件名含主体线索，请核对原件。'
        else:reason='单主体群，正文的企业全称或税号匹配。'
        id=uuid.uuid4().hex
        with closing(self.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            old=previous(db)
            if old:return old
            db.execute('INSERT OR IGNORE INTO originals VALUES(?,?)',(digest,raw))
            db.execute("""INSERT INTO documents(id,request_id,actor,room,period,name,source,message_time,received,hash,size,kind,excerpt,hints,reason,status)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'待确认')""",(id,request_id,employee,group,period,name,source,stamp,now(),digest,len(raw),classify(name,body),body[:3000],json.dumps(hints),reason))
            db.execute('UPDATE documents SET submitted_period=? WHERE id=?',(period,id))
            self.event(db,id,employee,'接收原件 · '+source+' · '+period)
            if auto:self.archive(db,self.row(db,id,employee),hints[0],employee,True)
            return self.public(self.row(db,id,employee))
    def confirm(self,id,employee,unit,period,item=None,override_reason=''):
        require(month_ok(period),'请选择有效所属月份')
        if not self.cfg['staff'][employee].get('canReview'):raise PermissionError('请由主办会计确认归属')
        with closing(self.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=self.row(db,id,employee)
            require(unit in visible_units(self.cfg,employee,r['room']),'单位不属于该服务群或无权办理')
            if item is not None:
                require(db.execute('SELECT 1 FROM requirements WHERE id=? AND unit=? AND period=?',(item,unit,period)).fetchone(),'应交项目与单位或月份不符')
            if r['status']!='待确认':
                require(r['unit']==unit and r['period']==period,'此文件已经办理，请刷新核对')
                if r['status']=='已归档':
                    saved=db.execute('SELECT item FROM coverage WHERE doc=?',(id,)).fetchone()
                    require((saved[0] if saved else None)==item,'这份资料已由会计办理，请刷新查看')
                return self.public(r)
            hints=json.loads(r['hints'])
            if hints and unit not in hints:
                require(isinstance(override_reason,str) and 0<len(override_reason.strip())<=500,'归属与识别建议不一致，请记录核对依据')
                self.event(db,id,employee,'人工核对不同抬头 · '+override_reason.strip())
            db.execute('UPDATE documents SET period=? WHERE id=?',(period,id))
            self.archive(db,self.row(db,id,employee),unit,employee,False)
            if item is not None and self.row(db,id,employee)['status']=='已归档':
                db.execute('INSERT INTO coverage(doc,item) VALUES(?,?)',(id,item))
                label=db.execute('SELECT label FROM requirements WHERE id=?',(item,)).fetchone()[0]
                self.event(db,id,employee,'核对月度应交项目 · '+label)
            return self.public(self.row(db,id,employee))
