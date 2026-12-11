import copy
import sys
import tempfile
from contextlib import closing
from datetime import date
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fee_ledger import FeeLedger
from intake_store import DEMO, Store
from operations import calendar_due, collection_open
from work_calendar import followup_due

def test():
    assert not collection_open('2026-11',date(2026,11,24))
    assert collection_open('2026-11',date(2026,11,25))
    assert collection_open('2026-11',date(2026,12,1))
    assert not calendar_due('2026-12-07',date(2026,11,29),12500)
    assert calendar_due('2026-12-07',date(2026,11,30),12500)
    assert calendar_due('2026-12-07',date(2026,12,6),12500)
    assert calendar_due('2026-12-07',date(2026,12,7),12500)
    assert not calendar_due('2026-12-07',date(2026,12,8),12500)
    assert not calendar_due('2026-12-07',date(2026,11,30),0)
    assert followup_due('2026-09-30')==('2026-10-09',True)
    assert followup_due('2026-10-08')==('2026-10-10',True)
    assert followup_due('2027-02-04')==('2027-02-15',True)
    assert followup_due('2028-02-01')[1] is False
    with tempfile.TemporaryDirectory(prefix='yf-cycle-') as tmp:
        cfg=copy.deepcopy(DEMO);cfg['staff']['lin']['units']=['a']
        store=Store(Path(tmp),cfg,Path(tmp)/'ocr')
        ops=FeeLedger(store).ops
        with closing(store.connect()) as db,db:
            db.execute("INSERT INTO requirements(unit,period,label,kind,owner) VALUES('a','2026-10','采购合同','合同','lin')")
            db.execute("INSERT INTO requirements(unit,period,label,kind,owner) VALUES('b','2026-10','付款回单','银行回单','lin')")
        with closing(store.connect()) as db,db:
            db.execute("INSERT INTO collection_template SELECT unit,label,kind,owner,period FROM requirements")
            db.execute("INSERT INTO requirements(unit,period,label,kind,owner) VALUES('a','2026-10','单次费用','其他资料','lin')")
        ops.open_collection(date(2026,11,24))
        with closing(store.connect()) as db:
            assert not db.execute("SELECT * FROM requirements WHERE period='2026-11'").fetchall()
        for _ in range(2):ops.open_collection(date(2026,11,25))
        with closing(store.connect()) as db:
            rows=db.execute("SELECT unit,label,owner FROM requirements WHERE period='2026-11'").fetchall()
            assert [tuple(row) for row in rows]==[('a','采购合同','lin')]
            assert db.execute('SELECT count(*) FROM coverage').fetchone()[0]==0
        assert 'lin' not in ops.people('b')
    print('通过 收票启动、跨月补件、7 个自然日及结清边界、节假日调休、清单续建幂等与单位权限。')

if __name__=='__main__':test()

