"""Exercise scoped review and concurrent decisions with disposable synthetic documents."""
import copy
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from intake_store import DEMO, Store

def main():
    config = copy.deepcopy(DEMO)
    config['staff']['second'] = dict(config['staff']['chen'], name='演练复核员')
    config['staff']['limited'] = dict(config['staff']['chen'], name='单单位演练会计', units=['a'])
    period = '2026-04'
    meta = dict(room='qa-shared', period=period, name='演练原件.txt', requestId='isolated-request', source='虚构样例')
    content = '虚构测试文件'.encode()
    with tempfile.TemporaryDirectory(prefix='yf-collab-store-') as tmp:
        store = Store(Path(tmp), config, Path(tmp) / 'no-ocr')
        doc = store.receive('lin', meta, content)
        assert len(store.list('limited')) == 0
        def confirm(pair):
            employee, company = pair
            try:
                result = store.confirm(doc['id'], employee, company, '2026-03')
                return result['unit']
            except ValueError:
                return None
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(confirm, [('chen','a'), ('second','b')]))
        assert results.count(None) == 1
        archived = store.receive('lin', meta, content)
        assert archived['period'] == '2026-03' and len(store.list('zhou')) == 1
        assert len(store.list('limited')) == int(archived['unit'] == 'a')
        reopened = Store(Path(tmp), config, Path(tmp) / 'no-ocr')
        assert reopened.detail(doc['id'], 'zhou')['confirmed_by'] in ('chen','second')
        assert len(reopened.detail(doc['id'], 'zhou')['events']) == 2
    print('通过 两人并发确认只落一次、改月后重传幂等、重开数据仍在、部分授权岗位无法查看多主体待认领文件。')

if __name__ == '__main__':
    main()
