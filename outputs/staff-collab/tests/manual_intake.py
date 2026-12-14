"""Run with python3 -B tests/manual_intake.py. Only synthesized, disposable data."""
import copy
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from corrections import Corrections
from fee_ledger import FeeLedger
from intake_store import DEMO, Store

PERIOD = '2026-04'
ROOM = 'qa-shared'


class ManualTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='yf-manual-intake-')
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.cfg = copy.deepcopy(DEMO)
        staff = self.cfg['staff']
        staff['second'] = dict(staff['chen'], name='演练复核员')
        staff['limited'] = dict(staff['chen'], name='演练 A 单位会计', units=['a'])
        staff['helper'] = dict(staff['lin'], name='演练辅助会计')
        staff['both'] = dict(staff['chen'], name='演练兼岗员', canUpload=True)
        self.store = Store(self.path, self.cfg, self.path / 'no-ocr')
        self.write = self.store.manual.save
        self.read = self.store.manual.list
        for unit in ('a', 'b'):
            for label in ('销售发票', '进项发票'):
                self.store.add_item('zhou', unit, PERIOD, label, '发票', 'lin')
        self.items = [i['id'] for i in self.store.checklist('chen', PERIOD)]
        self.payload = dict(action='create', room=ROOM, period=PERIOD, hint='b', requestId='manual-test-01',
                            name='演练销售发票', source='企微群文字', summary='测试群 · 尚未收到电子票',
                            amount='2000.5', reference='虚构材料，请在月底前跟进')

    def create(self, **extra):
        return self.write('lin', dict(self.payload, **extra))

    def claim(self, note, **extra):
        p = dict(action='confirm', id=note['id'], unit='a', item=self.items[0])
        return self.write('chen', dict(p, **extra))

    def receive(self, key, **extra):
        meta = dict(name=key + '.txt', source='虚构样例', room=ROOM, period=PERIOD, requestId='original-' + key)
        return self.store.receive('lin', dict(meta, **extra), ('演练样例 ' + key).encode())['id']

    def test_no_file_until_original(self):
        note = self.create()
        self.assertEqual(note['status'], '待确认')
        self.assertIsNone(note['unit'])
        self.assertEqual(note['amount'], '2000.50')
        self.assertEqual(self.read('limited'), [])
        self.assertEqual(self.read('helper'), [])
        self.assertEqual(self.read('zhou'), [note])
        confirmed = self.claim(note)
        self.assertEqual(confirmed['itemLabel'], '销售发票')
        self.assertEqual(confirmed['status'], '待补原件')
        self.assertEqual(self.read('limited')[0]['hint'], '')
        self.assertEqual(self.store.list('zhou'), [])
        with closing(self.store.connect()) as db:
            for table in ('originals', 'documents', 'coverage'):
                self.assertEqual(db.execute('SELECT count(*) FROM ' + table).fetchone()[0], 0)
        unit = self.store.overview('zhou', PERIOD)['units'][0]
        self.assertEqual(unit['files'], [])
        self.assertEqual(unit['items'][0]['files'], [])
        doc = self.receive('one')
        self.store.confirm(doc, 'chen', 'a', PERIOD)
        p = dict(action='link', id=note['id'], doc=doc)
        self.assertRaises(PermissionError, self.write, 'lin', p)
        linked = self.write('chen', p)
        self.assertEqual(self.write('chen', p), linked)
        self.assertEqual(linked['status'], '已补原件')
        self.assertEqual(linked['docName'], 'one.txt')
        self.assertEqual([e['actor'] for e in linked['events']], ['lin', 'chen', 'chen'])
        self.assertTrue(all(e['at'] for e in linked['events']))
        self.assertRaises(ValueError, self.write, 'zhou', dict(action='void', id=note['id'], reason='虚构'))
        reopened = Store(self.path, self.cfg, self.path / 'no-ocr')
        self.assertEqual(reopened.manual.list('liu'), [linked])
        units = reopened.overview('zhou', PERIOD)['units']
        self.assertEqual([f['id'] for f in units[0]['items'][0]['files']], [doc])
        self.assertEqual(units[1]['files'], [])

    def test_role_scope_and_validation(self):
        self.assertRaises(PermissionError, self.write, 'chen', self.payload)
        for bad in (dict(hint='c'), dict(room='other'), dict(period='2026-13'), dict(reference=' '),
                    dict(summary=''), dict(name=''), dict(source='x'*41), dict(requestId='bad')):
            self.assertRaises(ValueError, self.create, **bad)
        for bad in ('1.001', '1e2', 'abc', '-1', 'NaN', '1'*12, True):
            self.assertRaises(ValueError, self.create, amount=bad)
        note = self.create(hint='', amount='0')
        self.assertEqual(note['amount'], '0.00')
        p = dict(id=note['id'], action='confirm', unit='a', item=self.items[0])
        self.assertRaises(PermissionError, self.write, 'lin', p)
        self.assertRaises(ValueError, self.write, 'limited', p)
        self.assertRaises(ValueError, self.claim, note, unit='c', item=None)
        self.assertRaises(ValueError, self.claim, note, item=self.items[2])
        self.assertRaises(ValueError, self.claim, note, item=True)
        self.assertRaises(ValueError, self.write, 'chen', dict(action='confirm', id=note['id'], unit='a'))
        own = self.write('both', self.payload)
        self.assertRaises(PermissionError, self.write, 'both', dict(p, id=own['id']))

    def test_simultaneous_saves_and_reviews(self):
        with ThreadPoolExecutor(max_workers=2) as workers:
            records = list(workers.map(lambda _: self.create(), range(2)))
        self.assertEqual(records[0], records[1])
        self.assertEqual(len(self.read('zhou')), 1)
        self.assertRaises(ValueError, self.create, amount='100')
        def review(pair):
            who, unit = pair
            try:
                return self.write(who, dict(action='confirm', id=records[0]['id'], unit=unit, item=None))
            except ValueError:
                return None
        with ThreadPoolExecutor(max_workers=2) as workers:
            results = list(workers.map(review, [('chen', 'a'), ('second', 'b')]))
        self.assertEqual(results.count(None), 1)
        self.assertEqual(len(self.create()['events']), 2)

    def test_link_scope_and_coverage(self):
        note = self.claim(self.create())
        link = dict(action='link', id=note['id'])
        pending = self.receive('pending')
        self.assertRaises(ValueError, self.write, 'chen', dict(link, doc=pending))
        self.cfg['groups']['alternate'] = dict(name='其他演练群', units=['a'])
        for employee in self.cfg['staff'].values():
            employee['groups'] = [ROOM, 'alternate']
        for key, room, unit, period, item in [('unit', ROOM, 'b', PERIOD, None),
                                             ('room', 'alternate', 'a', PERIOD, None),
                                             ('month', ROOM, 'a', '2026-05', None),
                                             ('item', ROOM, 'a', PERIOD, self.items[1])]:
            doc = self.receive(key, room=room)
            self.store.confirm(doc, 'chen', unit, period, item)
            self.assertRaises(ValueError, self.write, 'chen', dict(link, doc=doc))
        self.assertEqual(self.read('zhou')[0]['status'], '待补原件')
        self.assertEqual(self.store.overview('zhou', PERIOD)['units'][0]['items'][0]['files'], [])
        extra = self.claim(self.create(requestId='manual-02', amount=''), item=None)
        self.assertEqual(extra['amount'], '')
        self.write('chen', dict(link, id=extra['id'], doc=doc))
        self.assertEqual(next(d for d in self.store.list('zhou') if d['id'] == doc)['itemLabel'], '进项发票')
        duplicate = self.claim(self.create(requestId='manual-03'), item=None)
        self.assertRaises(ValueError, self.write, 'chen', dict(link, id=duplicate['id'], doc=doc))

    def test_void(self):
        for index, actor in enumerate(['lin', 'zhou']):
            note = self.create(requestId='cancel-00' + str(index))
            if index:
                self.claim(note)
            p = dict(action='void', id=note['id'], reason='重复登记，作废演练')
            self.assertRaises(PermissionError, self.write, 'chen', p)
            self.assertRaises(ValueError, self.write, actor, dict(p, reason=''))
            result = self.write(actor, p)
            self.assertEqual(result['status'], '已作废')
            self.assertEqual(result['events'][-1]['actor'], actor)
            self.assertIn(p['reason'], result['events'][-1]['action'])
            self.assertEqual(self.write(actor, p), result)
            self.assertRaises(ValueError, self.claim, note)
        self.assertEqual(len(self.read('limited')), 1)

    def test_transfer_reopens_original_request(self):
        note = self.claim(self.create())
        doc = self.receive('transfer')
        self.store.confirm(doc, 'chen', 'a', PERIOD, self.items[0])
        self.write('chen', dict(action='link', id=note['id'], doc=doc))
        changes = Corrections(self.store, FeeLedger(self.store))
        change = changes.request('chen', dict(kind='资料', record=doc, target='b', item=self.items[2], reason='模拟核对'))
        changes.review('zhou', dict(id=change['id'], decision='批准', note='核验演练文件'))
        old = self.read('limited')[0]
        self.assertEqual(old['status'], '待补原件')
        self.assertIsNone(old['doc'])
        self.assertIsNone(old['docName'])
        self.assertEqual(old['events'][-1]['actor'], 'zhou')
        self.assertEqual(self.store.overview('zhou', PERIOD)['units'][0]['files'], [])
        self.assertEqual(self.store.detail(doc, 'zhou')['unit'], 'b')


if __name__ == '__main__':
    unittest.main(verbosity=2)
