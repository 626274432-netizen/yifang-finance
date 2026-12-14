import argparse
import base64
import copy
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from http import cookies
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs,urlencode,quote,unquote

from intake_store import Store,DEMO,MAX_BYTES,require,visible_units
from wecom_access import WeCom
from invoice_jobs import InvoiceJobs
from corrections import Corrections
from staff_tasks import employee_tasks
from monthly_service import MonthlyService
from monthly_reports import MonthlyReports
from report_files import TEMPLATE
from fee_ledger import BANDS, FeeLedger
from fee_standard import EXTRAS, REVISION
from seal_register import SealRegister
from risk_desk import RiskDesk
from specialty import Specialty
from policy_desk import PolicyDesk
from audit_feed import history

ROOT=Path(__file__).resolve().parent
GROUP_SAMPLES = {"YF-QA-A-01.pdf": "dc415efef6ebc6c454058f68fab8ecab04b9ee629b355c03207281c3c29e605a", "YF-QA-B-02.pdf": "0f19248d2d9110b8975175dc643a6c7930f0674f395a7a686e3494ac36d8b227"}
CONTRACT_SAMPLES = {'YF-QA-DRAFT.pdf': '9f5ca9816c0bf91aa0257e4759e681196b969a9c680e3083fc7797d9a3bf9474', 'YF-QA-SIGNED.pdf': 'da72058a34ebe2ee3c7808191082474dc19a7085eb66e3a01952fc33ab04c1d5'}
SDK_URL='https://wwcdn.weixin.qq.com/node/wework/wwopen/js/wecom-jssdk-2.4.0.js'
MIME={'.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8'}

class Handler(BaseHTTPRequestHandler):
    server_version='YifangIntake'
    def log_message(self,*args):
        pass  # OAuth codes and document identifiers do not belong in access logs.
    def reply(self,status,body=b'',content_type='application/json; charset=utf-8',extra=None):
        self.send_response(status)
        self.send_header('Content-Type',content_type)
        self.send_header('Content-Length',str(len(body)))
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        sdk=' https://wwcdn.weixin.qq.com' if self.server.live else ''
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'"+sdk+"; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        for key,value in (extra or {}).items():self.send_header(key,value)
        self.end_headers()
        self.wfile.write(body)
    def data(self,value,status=200):
        self.reply(status,json.dumps(value,ensure_ascii=False).encode())
    def cookie(self,name,value,maxage):
        if self.server.group_test:name='yf_testgroup_'+str(self.server.server_port)+'_'+name
        return '%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d%s'%(name,value,maxage,'; Secure' if self.server.live else '')
    def sealed(self,value,seconds):
        payload=base64.urlsafe_b64encode(json.dumps([value,int(time.time())+seconds]).encode()).decode()
        tag=hmac.new(self.server.key,payload.encode(),hashlib.sha256).hexdigest()
        return payload+'.'+tag
    def identity(self,name):
        if self.server.group_test:name='yf_testgroup_'+str(self.server.server_port)+'_'+name
        jar=cookies.SimpleCookie()
        try:
            jar.load(self.headers.get('Cookie',''))
            payload,tag=jar[name].value.split('.')
            if hmac.compare_digest(tag,hmac.new(self.server.key,payload.encode(),hashlib.sha256).hexdigest()):
                value,end=json.loads(base64.urlsafe_b64decode(payload))
                return value if end>time.time() else ''
        except (KeyError,ValueError,cookies.CookieError,TypeError):pass
        return ''
    def redirect(self,url,cookie=None):
        headers={'Location':url}
        if cookie:headers['Set-Cookie']=cookie
        self.reply(302,extra=headers)
    def actor(self):
        
        user=self.identity('yf_collab_employee')
        if user not in self.server.cfg['staff']:raise PermissionError('请从企业微信重新登录')
        return user
    def check_host(self):
        if self.headers.get('Host')!=urlsplit(self.server.origin).netloc:raise PermissionError('请求地址不属于本应用')
    def payload(self,limit):
        size=int(self.headers.get('Content-Length','0'))
        require(0<size<=limit,'文件为空或超出允许大小')
        self.connection.settimeout(45)
        payload=self.rfile.read(size)
        require(len(payload)==size,'文件传输中断，请重试')
        return payload
    def static(self,p):
        if not p.is_file():return self.data({'error':'页面不存在'},404)
        self.reply(200,p.read_bytes(),MIME[p.suffix])
    def do_GET(self):
        try:self.get()
        except PermissionError as e:self.data({'error':str(e)},403)
        except (ValueError,KeyError) as e:self.data({'error':str(e)},400)
        except (sqlite3.Error,OSError):self.data({'error':'收件服务暂不可用，请稍后重试'},503)
    def get(self):
        self.check_host()
        q=urlsplit(self.path); path=q.path; s=self.server
        if path=='/':return self.redirect('/intake')
        if path=='/api/health':return self.data({'module':'yifang-staff-collab-v1','demo':not s.live,'localGroupTest':s.group_test,'manualEnabled':True,'customerTrial':s.customer_trial})
        if path=='/login' and not s.live:return self.static(ROOT/'assets'/'login.html')
        if s.live and path=='/auth/return':
            params=parse_qs(q.query)
            state=params.get('state',[''])[0]
            require(state and hmac.compare_digest(state,self.identity('yf_collab_state')),'登录确认已失效，请重新打开应用')
            code=params.get('code',[''])[0]
            require(code,'员工登录未完成')
            user=s.wx.member(code)
            if not user or user not in s.cfg['staff']:raise PermissionError('该身份未获一方员工授权')
            # Consume OAuth code and redirect to a clean, fixed JS signature URL.
            return self.redirect('/intake',self.cookie('yf_collab_employee',self.sealed(user,28800),28800))
        if path=='/intake':
            if s.live and self.identity('yf_collab_employee') not in s.cfg['staff']:
                state=secrets.token_urlsafe(20)
                link='https://open.weixin.qq.com/connect/oauth2/authorize?'+urlencode({'appid':s.cfg['corpId'],'redirect_uri':s.origin+'/auth/return','response_type':'code','scope':'snsapi_base','agentid':s.cfg['agentId'],'state':state})+'#wechat_redirect'
                return self.redirect(link,self.cookie('yf_collab_state',self.sealed(state,300),300))
            if not s.live and self.identity('yf_collab_employee') not in s.cfg['staff']:return self.redirect('/login')
            if q.query:return self.redirect('/intake')
            return self.static(ROOT/'assets'/'intake.html')
        if path in ['/assets/manual.js','/assets/manual.css','/assets/intake.js','/assets/intake.css','/assets/picker.js','/assets/nav.js','/assets/navigation.css','/assets/invoices.js','/assets/repairs.js','/assets/monthly-report.js','/assets/service.js','/assets/fee-standard.js','/assets/collab.js','/assets/login.js','/assets/operations.js','/assets/riskdesk.js','/assets/specialty.js','/assets/seals.js']:
            return self.static(ROOT/'assets'/Path(path).name)
        if not s.live and not s.customer_trial and path.startswith('/suite/') and path=='/suite/'+Path(path).name and Path(path).suffix in MIME:
            if self.identity('yf_collab_employee') not in s.cfg['staff']:return self.redirect('/login')
            return self.static(ROOT/'suite'/Path(path).name)
        user=self.actor()
        if s.group_test and path.startswith('/api/sample/'):
            name=path[len('/api/sample/'):]
            allowed = dict(CONTRACT_SAMPLES)
            if s.cfg['staff'][user].get('canUpload'):allowed.update(GROUP_SAMPLES)
            if name not in allowed:
                raise PermissionError('仅收件岗位可选择本批样张')
            raw=(ROOT/'tests'/'samples'/name).read_bytes()
            require(hashlib.sha256(raw).hexdigest()==allowed[name],'样张内容与测试批次不符')
            return self.reply(200,raw,'application/pdf')
        if path=='/api/context':
            person=s.cfg['staff'][user]
            groups={k:{'name':s.cfg['groups'][k]['name'],'units':visible_units(s.cfg,user,k),'multi':len(s.cfg['groups'][k]['units'])>1} for k in person['groups']}
            ids={i for g in groups.values() for i in g['units']}
            return self.data({'module':'yifang-staff-collab-v1','manualEnabled':True,'customerTrial':s.customer_trial,'role':person.get('role','员工'),'canApprove':bool(person.get('canApprove')),'canUpload':bool(person.get('canUpload')),'canSupervise':bool(person.get('canSupervise')),'reviewers':{k:{'name':v['name'],'supervisor':bool(v.get('canSupervise')),'groups':{g:[u for u in visible_units(s.cfg,k,g) if u in groups[g]['units']] for g in groups if g in v['groups']}} for k,v in s.cfg['staff'].items() if v.get('canReview') and ids.intersection(s.store.permitted_units(k))},'owners':{k:v['name'] for k,v in s.cfg['staff'].items() if v.get('canUpload') and ids.intersection(s.store.permitted_units(k))},'employee':user,'name':person['name'],'canReview':person.get('canReview') is True,'demo':not s.live,'testSamples':GROUP_SAMPLES if s.group_test else None,'groups':groups,'units':{i:s.cfg['units'][i]['name'] for i in ids},'corpId':s.cfg.get('corpId'),'agentId':s.cfg.get('agentId'),'sdk':SDK_URL if s.live else None})
        if path=='/api/tasks':return self.data(employee_tasks(s,user))
        if path=='/api/changes':return self.data(s.changes.list(user))
        if path=='/api/month-basis':
            params=parse_qs(q.query)
            return self.data(s.fees.months(user,params.get('contract',[''])[0],params.get('period',[''])[0]))
        if path=='/api/policy':return self.data(s.policy.list(user))
        if path=='/api/special-jobs':return self.data(s.special.board(user))
        if path=='/api/history':
            params=parse_qs(q.query)
            return self.data(history(s.store,user,params.get('unit',[''])[0],params.get('page',['1'])[0]))
        if path=='/api/seals':return self.data(s.seals.list(user))
        if path=='/api/seal-history':return self.data(s.seals.history(user,parse_qs(q.query).get('id',[''])[0]))
        if path=='/api/control-board':return self.data(s.risk.board(user))
        if path=='/api/report-risk-options':
            params=parse_qs(q.query)
            return self.data(s.reports.discovery(user,params.get('unit',[''])[0],params.get('period',[''])[0]))
        if path=='/api/fee-standard/image':return self.reply(200,(ROOT/'fee-standard.jpg').read_bytes(),'image/jpeg')
        if path=='/api/fee-standard':return self.data(dict(bands=BANDS,extras=EXTRAS,revision=REVISION))
        if path=='/api/fee-bands':return self.data(BANDS)
        if path=='/api/fee-ledger':return self.data(s.fees.ledger(user))
        if path=='/api/report-template':
            return self.reply(200,TEMPLATE.read_bytes(),'application/vnd.openxmlformats-officedocument.wordprocessingml.document',{'Content-Disposition':"attachment; filename=monthly-report-template.docx"})
        if path.startswith('/api/monthly-reports/'):
            _,_,_,key,kind=path.split('/')
            name,raw=s.reports.download(user,int(key),kind)
            mime={'pdf':'application/pdf','bundle':'application/zip','word':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}[kind]
            return self.reply(200,raw,mime,{'Content-Disposition':"attachment; filename*=UTF-8''"+quote(name,safe='')})
        if path=='/api/month-service':return self.data(s.monthly.board(user,parse_qs(q.query).get('period',[''])[0]))
        if path in ('/api/checklist','/api/overview'):
            period=parse_qs(q.query).get('period',[''])[0]
            if path=='/api/overview' and not s.cfg['staff'][user].get('canSupervise'):raise PermissionError('主管方可查看全组跟进表')
            return self.data((s.monthly.board if path=='/api/overview' else s.store.checklist)(user,period))
        if path=='/api/field-jobs':return self.data(s.fees.ops.jobs(user))
        if path.startswith(('/api/contract-original/','/api/contract-draft/')):
            name,raw=s.fees.ops.original(user,int(path.rsplit('/',1)[1]),path.startswith('/api/contract-draft/'))
            return self.reply(200,raw,'application/octet-stream',{'Content-Disposition':"attachment; filename*=UTF-8''"+quote(name,safe='')})
        if path=='/api/invoices':return self.data(s.invoices.list(user))
        if path=='/api/manual-intake':return self.data(s.store.manual.list(user))
        if path=='/api/documents':return self.data(s.store.list(user))
        parts=path.split('/')
        if len(parts) in (4,5) and parts[1:3]==['api','documents']:
            if len(parts)==4:return self.data(s.store.detail(parts[3],user))
            if parts[4]=='original':
                name,raw=s.store.original(parts[3],user)
                return self.reply(200,raw,'application/octet-stream',{'Content-Disposition':"attachment; filename*=UTF-8''"+quote(name,safe='')})
        self.data({'error':'页面不存在'},404)
    def do_POST(self):
        try:
            self.check_host()
            s=self.server
            if self.headers.get('Origin')!=s.origin or self.headers.get('X-Intake')!='1':
                raise PermissionError('请通过本应用提交')
            if self.path=='/api/login' and not s.live:
                form=json.loads(self.payload(1024))
                user=form.get('user','')
                credentials={'lin':'lin-demo','chen':'chen-demo','zhou':'zhou-demo','liu':'liu-demo'}
                if user not in credentials or not hmac.compare_digest(str(form.get('password','')).encode(),credentials[user].encode()):
                    raise PermissionError('演练账号或口令有误')
                return self.reply(200,b'{}',extra={'Set-Cookie':self.cookie('yf_collab_employee',self.sealed(user,28800),28800)})
            if self.path=='/api/logout':return self.reply(200,b'{}',extra={'Set-Cookie':self.cookie('yf_collab_employee','',0)})
            user=self.actor()
            if self.path=='/api/import':
                meta=json.loads(unquote(self.headers.get('X-File-Meta','')))
                require(isinstance(meta,dict),'选件信息无效')
                if s.live:require(meta.get('source')!='虚构样例','正式模式不接收演练样例')
                if s.group_test:
                    name=meta.get('name')
                    require(meta.get('room')=='qa-shared' and meta.get('source')=='虚构样例' and name in GROUP_SAMPLES,'本批仅接收测试群的两份指定样张')
                    raw=self.payload(16384)
                    require(hashlib.sha256(raw).hexdigest()==GROUP_SAMPLES[name],'原件校验不符')
                else:
                    raw=self.payload(MAX_BYTES)
                return self.data(s.store.receive(user,meta,raw))
            if self.path in ('/api/contract-sign','/api/fee-contract','/api/contract-resubmit'):
                meta=json.loads(unquote(self.headers.get('X-File-Meta','')))
                raw=self.payload(MAX_BYTES)
                if s.group_test:
                    sample='YF-QA-SIGNED.pdf' if self.path=='/api/contract-sign' else 'YF-QA-DRAFT.pdf'
                    require(hashlib.sha256(raw).hexdigest()==CONTRACT_SAMPLES[sample],'请使用本环节专用的测试样张')
                if self.path=='/api/fee-contract':return self.data(s.fees.create(user,meta,raw))
                if self.path=='/api/contract-resubmit':return self.data(s.fees.create(user,meta,raw))
                return self.data(s.fees.ops.sign(user,meta,raw))
            limit=8192
            if self.path in ('/api/special-job','/api/monthly-reports','/api/report-preview'):
                limit=262144
            elif self.path in ('/api/control-entry','/api/manual-intake','/api/contract-manual-draft','/api/contract-manual-sign'):
                limit=32768
            p=json.loads(self.payload(limit))
            require(isinstance(p,dict),'请提交表单对象')
            if self.path=='/api/manual-intake':return self.data(s.store.manual.save(user,p))
            if self.path=='/api/contract-manual-draft':return self.data(s.fees.create(user,p))
            if self.path=='/api/contract-manual-sign':return self.data(s.fees.ops.sign(user,p,None))
            if self.path=='/api/policy-step':return self.data(s.policy.update(user,p))
            if self.path=='/api/special-job':return self.data(s.special.save(user,p))
            if self.path=='/api/seals':return self.data(s.seals.save(user,p))
            if self.path=='/api/control-entry':return self.data(s.risk.entry(user,p))
            if self.path=='/api/control-review':return self.data(s.risk.review(user,p))
            if self.path=='/api/field-message':return self.data(s.fees.ops.field_message(user,p))
            if self.path=='/api/contract-onboarding':return self.data(s.fees.ops.onboard(user,p))
            if self.path=='/api/field-jobs':return self.data(s.fees.ops.job(user,p))
            if self.path=='/api/contract-review':return self.data(s.fees.ops.decide_contract(user,p))
            if self.path=='/api/fee-request':return self.data(s.fees.ops.fee_change(user,p))
            if self.path=='/api/changes':return self.data(s.changes.request(user,p))
            if self.path=='/api/change-review':return self.data(s.changes.review(user,p))
            if self.path=='/api/monthly-reports':return self.data(s.reports.update(user,p))
            if self.path=='/api/report-preview':return self.reply(200,s.reports.update(user,p,preview=True),'application/pdf')
            if self.path=='/api/month-service':return self.data(s.monthly.update(user,p))
            if self.path=='/api/bill-notice':return self.data(s.fees.ops.notice(user,p))
            if self.path=='/api/fee-draft':return self.data(s.fees.draft(user,p))
            if self.path=='/api/fee-determine':return self.data(s.fees.determine(user,p))
            if self.path=='/api/fee-review':return self.data(s.fees.review(user,p))
            if self.path=='/api/fee-payment':return self.data(s.fees.receive(user,p))
            if self.path=='/api/invoices':return self.data(s.invoices.create(user,p))
            if self.path=='/api/invoice-step':return self.data(s.invoices.step(user,p))
            if self.path=='/api/confirm':return self.data(s.store.confirm(p['id'],user,p['unit'],p['period'],p.get('item'),p.get('overrideReason','')))
            if self.path=='/api/match-item':return self.data(s.store.match_item(user,p['id'],p['item']))
            if self.path=='/api/collection-template':return self.data(s.store.recurring(user,p['item'],p['enabled']))
            if self.path=='/api/checklist':return self.data(s.store.add_item(user,p['unit'],p['period'],p['label'],p['kind'],p['owner'],p.get('recurring',False)))
            if self.path=='/api/sign' and s.live:return self.data(s.wx.sign(p['kind'],p['url']))
            self.data({'error':'无此操作'},404)
        except PermissionError as e:self.data({'error':str(e)},403)
        except (ValueError,KeyError,TypeError) as e:self.data({'error':str(e)},400)
        except (sqlite3.Error,OSError):self.data({'error':'收件服务暂不可用，请稍后重试'},503)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--port',type=int,default=18847)
    ap.add_argument('--data-dir',type=Path)
    mode=ap.add_mutually_exclusive_group()
    mode.add_argument('--live-config',type=Path)
    mode.add_argument('--local-group-test',action='store_true')
    mode.add_argument('--customer-trial',action='store_true',help='隔离的空白试用台账，仅接收内置演练原件')
    ap.add_argument('--open-browser',action='store_true')
    opt=ap.parse_args()
    os.umask(0o077)
    s=ThreadingHTTPServer(('127.0.0.1',opt.port),Handler)
    s.customer_trial=opt.customer_trial
    s.group_test=opt.local_group_test or opt.customer_trial
    s.live=opt.live_config is not None
    s.cfg=json.loads(opt.live_config.read_text()) if s.live else DEMO
    if s.group_test:
        s.cfg=copy.deepcopy(DEMO)
        s.cfg['units'].pop('c')
        s.cfg['groups']={'qa-shared':{'name':'测试群','units':['a','b']}}
        for person in s.cfg['staff'].values():person['groups']=['qa-shared']
    s.origin=s.cfg['origin'] if s.live else 'http://127.0.0.1:'+str(s.server_port)
    if s.live:
        require(opt.data_dir and s.cfg.get('secret') and s.cfg.get('corpId') and s.cfg.get('agentId') and s.cfg.get('staff'),'请指定独立数据目录和自建应用配置')
        origin=urlsplit(s.origin)
        require(origin.scheme=='https' and origin.netloc and s.origin=='https://'+origin.netloc,'应用地址须为 HTTPS 域名')
        s.wx=WeCom(s.cfg)
    if s.live:
        for person in s.cfg['staff'].values():
            role=person.get('role')
            if role=='总经理':
                person.update(canApprove=True,canSupervise=True,groups=list(s.cfg['groups']))
                person.pop('units',None)
            elif role=='主办会计' or (person.get('name')=='宋会计' and role in ('主管','主管会计')):
                person.update(role='主办会计',canReview=True,canSupervise=False,canApprove=False)
            elif role in ('主管','主管会计'):
                person.update(role='主管会计',canReview=True,canSupervise=True)
    s.key=secrets.token_bytes(32)
    data=(opt.data_dir or ROOT/'collab-data')/('customer-trial' if s.customer_trial else 'local-test-group' if s.group_test else 'employee' if s.live else 'sandbox')
    s.store=Store(data,s.cfg,ROOT/'bin'/'ocr',seed_demo=s.group_test)
    s.invoices=InvoiceJobs(s.store)
    s.monthly=MonthlyService(s.store)
    s.fees=FeeLedger(s.store)
    s.seals=SealRegister(s.store)
    s.risk=RiskDesk(s.store)
    s.reports=MonthlyReports(s.store,s.risk)
    s.special=Specialty(s.store)
    s.policy=PolicyDesk(s.store)
    s.changes=Corrections(s.store,s.fees)
    print(s.origin,flush=True)
    from datetime import datetime
    from fee_ledger import CHINA
    from threading import Thread, Event
    stop=Event()
    def collection_clock():
        while not stop.is_set():
            try:
                s.fees.ops.open_collection(datetime.now(CHINA).date())
                s.risk.scheduled_scan()
            except sqlite3.Error as error:
                print('本机定时检查暂未完成，将在下一轮重试：'+type(error).__name__,flush=True)
            stop.wait(60)
    Thread(target=collection_clock,daemon=True).start()
    if opt.open_browser and not s.live:
        import webbrowser
        print('试用期间请保留本窗口，按 Control-C 停止服务。',flush=True)
        Thread(target=webbrowser.open,args=(s.origin+'/intake',),daemon=True).start()
    try:s.serve_forever()
    finally:stop.set()

if __name__=='__main__':main()
