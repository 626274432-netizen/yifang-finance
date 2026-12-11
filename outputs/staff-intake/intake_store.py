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
    "staff": {"demo": {"name": "演练会计", "canReview": True, "groups": ["qa-shared","qa-single"]}}
}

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
    def __init__(self, directory, cfg, ocr):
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
            """)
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
            reviews_whole_group=person.get('canReview') is True and set(visible_units(self.cfg,employee,room))==set(self.cfg['groups'][room]['units'])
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
        return d
    def list(self,employee):
        with closing(self.connect()) as db:
            return [self.public(r) for r in db.execute('SELECT * FROM documents ORDER BY rowid DESC') if self.allowed(r,employee)]
    def detail(self,id,employee):
        with closing(self.connect()) as db:
            row=self.public(self.row(db,id,employee))
            row['events']=[dict(x) for x in db.execute('SELECT at,actor,action FROM events WHERE doc=? ORDER BY rowid',(id,))]
            return row
    def original(self,id,employee):
        with closing(self.connect()) as db:
            r=self.row(db,id,employee)
            return r['name'],db.execute('SELECT bytes FROM originals WHERE hash=?',(r['hash'],)).fetchone()[0]
    def event(self,db,id,actor,action):
        db.execute('INSERT INTO events VALUES(?,?,?,?)',(id,now(),actor,action))
    def archive(self,db,r,unit,actor,automatic):
        prior=db.execute("SELECT id FROM documents WHERE hash=? AND period=? AND unit=? AND status='已归档'",(r['hash'],r['period'],unit)).fetchone()
        status='重复交接' if prior else '已归档'
        db.execute('UPDATE documents SET unit=?,status=?,origin=?,confirmed_by=?,confirmed_at=? WHERE id=?',
                   (unit,status,prior[0] if prior else None,actor,now(),r['id']))
        self.event(db,r['id'],actor,('自动归档' if automatic else '会计确认归属')+' · '+self.cfg['units'][unit]['name']+' · '+r['period']+' · '+status)
    def receive(self,employee,meta,raw):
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
                require(all(row[k]==v for k,v in [('hash',digest),('name',name),('room',group),('period',period),('source',source),('message_time',stamp)]),'导入编号冲突，请重新选件')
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
            self.event(db,id,employee,'接收原件 · '+source)
            if auto:self.archive(db,self.row(db,id,employee),hints[0],employee,True)
            return self.public(self.row(db,id,employee))
    def confirm(self,id,employee,unit,period):
        require(month_ok(period),'请选择有效所属月份')
        require(self.cfg['staff'][employee].get('canReview') is True,'请由有归属确认权限的会计办理')
        with closing(self.connect()) as db,db:
            db.execute('BEGIN IMMEDIATE')
            r=self.row(db,id,employee)
            require(unit in visible_units(self.cfg,employee,r['room']),'单位不属于该服务群或无权办理')
            if r['status']!='待确认':
                require(r['unit']==unit and r['period']==period,'此文件已经办理，请刷新核对')
                return self.public(r)
            db.execute('UPDATE documents SET period=? WHERE id=?',(period,id))
            self.archive(db,self.row(db,id,employee),unit,employee,False)
            return self.public(self.row(db,id,employee))
