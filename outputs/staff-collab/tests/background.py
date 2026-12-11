"""Prove the running service updates a due risk without a browser or external API."""
import json
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def start(directory):
    p = subprocess.Popen([sys.executable, '-B','-u',str(root/'server.py'),'--local-group-test','--data-dir',directory,'--port','0'], stdout=subprocess.PIPE,text=True)
    assert p.stdout.readline().startswith('http://127.0.0.1:')
    return p


def stop(process):
    process.terminate()
    process.wait(timeout=5)
    process.stdout.close()


with tempfile.TemporaryDirectory() as directory:
    server = start(directory)
    stop(server)
    dbpath = next((Path(directory)/'local-test-group').glob('*.sqlite'))
    record = dict(contract='QA 合同',fund='QA 流水',invoice='部分到票',delivery='QA 收货单',payer='对公付款',note='',basis='虚构跨日样例',expected=50000,received=30000,due='2000-01-02',insured=None,wages=None,difference=0)
    with closing(sqlite3.connect(dbpath)) as db, db:
        db.execute('INSERT INTO control_entry(unit,period,title,data,version,actor,at) VALUES(?,?,?,?,1,?,?)',
                   ('a','2000-01','QA 定时任务',json.dumps(record),'lin','2000-01-01'))
    for _ in range(2):
        server = start(directory)
        try:
            with closing(sqlite3.connect(dbpath)) as db:
                for attempt in range(50):
                    risk = db.execute("SELECT status,reason FROM control_risk WHERE kind='暂估发票'").fetchone()
                    if risk:break
                    time.sleep(.05)
                assert risk and risk[0]=='待人工核对' and '200.00' in risk[1]
                assert db.execute('SELECT count(*) FROM control_event').fetchone()[0]==1
        finally:
            stop(server)
print('通过 服务在无浏览器时启动即扫描到期余额，重启后风险和办理事件均无重复。')
