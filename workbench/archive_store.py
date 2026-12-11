"""Local queue shared by the Linux collector and the Mac staff gateway."""
import base64
import hashlib
import json
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent / 'private' / 'archive'
MAX_FILE = 32 * 1024 * 1024

@contextmanager
def database(root=ROOT):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    con = sqlite3.connect(root / 'archive.sqlite', timeout=20)
    con.row_factory = sqlite3.Row
    try:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS rooms(corp TEXT, room TEXT, service_group TEXT NOT NULL, PRIMARY KEY(corp,room));
        CREATE TABLE IF NOT EXISTS progress(corp TEXT PRIMARY KEY, seq INTEGER DEFAULT 0, checked INTEGER, error TEXT);
        CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,corp TEXT,room TEXT,seq INTEGER,sender TEXT,
            sent INTEGER,name TEXT,size INTEGER,hash TEXT,data BLOB,problem TEXT, UNIQUE(corp,seq));
        """)
        with con:
            yield con
    finally:
        con.close()

def save_attachment(con, corp, seq, message, name, content, problem=''):
    key = hashlib.sha256((corp+'\0'+message['msgid']).encode()).hexdigest()
    con.execute("INSERT OR IGNORE INTO attachments VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                ('wx-'+key,corp,message['roomid'],seq,message['from'],message['msgtime'],name,
                 len(content),hashlib.sha256(content).hexdigest() if not problem else '',content,problem))

def read_queue(con,corp,after):
    rows=con.execute("""SELECT a.id,a.room,a.seq,a.sender,a.sent,a.name,a.size,a.hash,a.problem,r.service_group
        FROM attachments a JOIN rooms r ON r.room=a.room AND r.corp=a.corp
        WHERE a.corp=? AND a.seq>? ORDER BY a.seq LIMIT 24""",(corp,int(after)))
    return [dict(row) for row in rows]

def read_file(con,corp,doc_id):
    row=con.execute("""SELECT data,problem FROM attachments a JOIN rooms r ON r.room=a.room AND r.corp=a.corp
        WHERE a.id=? AND a.corp=?""",(doc_id,corp)).fetchone()
    if not row or row['problem']:
        raise ValueError('资料原件暂不可用')
    return {'bytes':base64.b64encode(row['data']).decode()}

def settings(root=ROOT):
    path=root/'config.json'
    return json.loads(path.read_text()) if path.is_file() else {}

def state(con,corp,root=ROOT):
    cfg=settings(root)
    progress=con.execute("SELECT seq,checked,error FROM progress WHERE corp=?",(corp,)).fetchone()
    return {'configured':bool(cfg.get('corp_id')==corp and cfg.get('secret') and cfg.get('keys')),
            'heartbeat':dict(progress) if progress else None,
            'rooms':[dict(r) for r in con.execute("SELECT room,service_group FROM rooms WHERE corp=?",(corp,))]}
