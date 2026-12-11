import concurrent.futures
import json
import secrets
import tempfile
import unittest
import sys
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit,parse_qs
from http.client import HTTPConnection
import threading
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from server import Handler,ThreadingHTTPServer
from intake_store import Store,DEMO
from wecom_access import WeCom

class TestIntake(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.cfg=json.loads(json.dumps(DEMO))
        self.cfg['staff']['limited']={'name':'第二位演练会计','groups':['qa-shared'],'units':['b']}
        self.store=Store(Path(self.temp.name),self.cfg,Path('/nonexistent-qa-ocr'))
        self.meta={'room':'qa-shared','period':'2026-10','name':'合同.txt','source':'本机上传','requestId':'qa-request-one'}
        self.body='虚构合同，青禾咨询有限公司。'.encode()
    def test_roles_and_conflicting_scopes(self):
        m=self.store.receive('demo',self.meta,self.body)
        self.assertEqual(self.store.list('limited'),[])
        with self.assertRaises(ValueError):self.store.original(m['id'],'limited')
        with self.assertRaises(ValueError):self.store.confirm(m['id'],'demo','c','2026-10')
        self.store.confirm(m['id'],'demo','b','2026-10')
        self.assertEqual(self.store.original(m['id'],'limited')[1],self.body)
        with self.assertRaises(ValueError):self.store.confirm(m['id'],'demo','a','2026-10')
        # A subset of permitted companies must never make a multi-company group appear single.
        other=self.store.receive('limited',{**self.meta,'requestId':'qa-second-01'},self.body)
        self.assertEqual(other['status'],'待确认')
    def test_repeat_and_concurrent_submissions(self):
        def receive(_):return self.store.receive('demo',self.meta,self.body)['id']
        with concurrent.futures.ThreadPoolExecutor(3) as pool: ids=list(pool.map(receive,range(3)))
        self.assertEqual(len(set(ids)),1)
        with self.assertRaises(ValueError):self.store.receive('demo',self.meta,b'other content')
        b=self.store.receive('demo',{**self.meta,'requestId':'qa-request-two'},self.body)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda i:self.store.confirm(i,'demo','a','2026-10'),[ids[0],b['id']]))
        self.assertEqual(sorted(r['status'] for r in results),sorted(['已归档','重复交接']))
        # Same original for another legal entity or service month is valid.
        for n,unit,month in [(3,'b','2026-10'),(4,'a','2026-11')]:
            draft=self.store.receive('demo',{**self.meta,'requestId':'qa-request-'+str(n)},self.body)
            self.assertEqual(self.store.confirm(draft['id'],'demo',unit,month)['status'],'已归档')
    def test_employee_to_accountant(self):
        self.cfg['staff']['clerk']={'name':'演练收件员','groups':['qa-shared'],'canReview':False}
        draft=self.store.receive('clerk',self.meta,self.body)
        with self.assertRaises(ValueError):self.store.confirm(draft['id'],'clerk','b','2026-10')
        self.assertEqual(self.store.list('demo')[0]['id'],draft['id'])
        saved=self.store.confirm(draft['id'],'demo','b','2026-10')
        self.assertEqual(saved['actor'],'clerk')
        self.assertEqual(saved['confirmed_by'],'demo')
    def test_unknown_mixed_and_filename_only(self):
        for number,(room,name,data) in enumerate([('qa-single','云杉演练有限公司.txt','无抬头内容'),('qa-single','测试.txt','云杉演练有限公司 青禾咨询有限公司'),('qa-shared','混合.txt','青禾商贸有限公司 青禾咨询有限公司')]):
            d=self.store.receive('demo',{**self.meta,'room':room,'name':name,'requestId':'qa-mixed-'+str(number)},data.encode())
            self.assertEqual(d['status'],'待确认')
    def test_signed_approach_and_authentication(self):
        cfg={**self.cfg,'origin':'https://qa.example.invalid','corpId':'testcorp','agentId':88,'secret':'unused'}
        wx=WeCom(cfg);calls=[]
        def fake(path,params):
            calls.append(path)
            return {'gettoken':{'access_token':'simulation','expires_in':7200},'get_jsapi_ticket':{'ticket':'test-corp-ticket','expires_in':7200},'ticket/get':{'ticket':'test-agent-ticket','expires_in':7200},'auth/getuserinfo':{'userid':'demo'}}[path]
        wx.get=fake
        srv=ThreadingHTTPServer(('127.0.0.1',0),Handler);srv.cfg=cfg;srv.store=self.store;srv.origin=cfg['origin'];srv.live=True;srv.key=secrets.token_bytes(32);srv.wx=wx
        thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
        self.addCleanup(srv.server_close);self.addCleanup(srv.shutdown)
        def request(path,cookie='',data=None):
            conn=HTTPConnection('127.0.0.1',srv.server_port)
            headers={'Host':'qa.example.invalid','Cookie':cookie,'Origin':cfg['origin'],'X-Intake':'1'}
            conn.request('POST' if data else 'GET',path,body=json.dumps(data) if data else None,headers=headers)
            r=conn.getresponse();s,h,b=r.status,dict(r.getheaders()),r.read();conn.close();return s,h,b
        self.assertEqual(request('/api/documents')[0],403)
        status,headers,_=request('/intake');self.assertEqual(status,302)
        state=parse_qs(urlsplit(headers['Location']).query)['state'][0]
        cookie=headers['Set-Cookie'].split(';')[0]
        self.assertEqual(request('/auth/return?code=fake&state=wrong',cookie)[0],400)
        _,res,_=request('/auth/return?code=fake&state='+state,cookie)
        session=res['Set-Cookie'].split(';')[0]
        self.assertEqual(request('/api/context',session)[0],200)
        import hashlib
        for kind in ('agent','corp','corp'):
            status,_,data=request('/api/sign',session,{'kind':kind,'url':cfg['origin']+'/intake'})
            self.assertEqual(status,200);d=json.loads(data)
            expected='jsapi_ticket=test-'+kind+'-ticket&noncestr='+d['nonceStr']+'&timestamp='+str(d['timestamp'])+'&url='+cfg['origin']+'/intake'
            self.assertEqual(d['signature'],hashlib.sha1(expected.encode()).hexdigest())
        self.assertEqual(calls.count('gettoken'),1);self.assertEqual(calls.count('get_jsapi_ticket'),1)
        self.assertEqual(request('/api/sign',session,{'kind':'agent','url':'https://another.invalid/intake'})[0],400)
if __name__=='__main__':unittest.main(verbosity=2)
