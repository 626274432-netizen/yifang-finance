import argparse
import base64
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

ROOT=Path(__file__).resolve().parent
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
        return '%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d%s'%(name,value,maxage,'; Secure' if self.server.live else '')
    def sealed(self,value,seconds):
        payload=base64.urlsafe_b64encode(json.dumps([value,int(time.time())+seconds]).encode()).decode()
        tag=hmac.new(self.server.key,payload.encode(),hashlib.sha256).hexdigest()
        return payload+'.'+tag
    def identity(self,name):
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
        if not self.server.live:return 'demo'
        user=self.identity('yf_employee')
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
        if s.live and path=='/auth/return':
            params=parse_qs(q.query)
            state=params.get('state',[''])[0]
            require(state and hmac.compare_digest(state,self.identity('yf_state')),'登录确认已失效，请重新打开应用')
            code=params.get('code',[''])[0]
            require(code,'员工登录未完成')
            user=s.wx.member(code)
            if not user or user not in s.cfg['staff']:raise PermissionError('该身份未获一方员工授权')
            # Consume OAuth code and redirect to a clean, fixed JS signature URL.
            return self.redirect('/intake',self.cookie('yf_employee',self.sealed(user,28800),28800))
        if path=='/intake':
            if s.live and self.identity('yf_employee') not in s.cfg['staff']:
                state=secrets.token_urlsafe(20)
                link='https://open.weixin.qq.com/connect/oauth2/authorize?'+urlencode({'appid':s.cfg['corpId'],'redirect_uri':s.origin+'/auth/return','response_type':'code','scope':'snsapi_base','agentid':s.cfg['agentId'],'state':state})+'#wechat_redirect'
                return self.redirect(link,self.cookie('yf_state',self.sealed(state,300),300))
            if q.query:return self.redirect('/intake')
            return self.static(ROOT/'assets'/'intake.html')
        if path in ['/assets/intake.js','/assets/intake.css','/assets/picker.js']:
            return self.static(ROOT/'assets'/Path(path).name)
        if not s.live and path.startswith('/suite/') and path=='/suite/'+Path(path).name and Path(path).suffix in MIME:
            return self.static(ROOT/'suite'/Path(path).name)
        user=self.actor()
        if path=='/api/context':
            person=s.cfg['staff'][user]
            groups={k:{'name':s.cfg['groups'][k]['name'],'units':visible_units(s.cfg,user,k),'multi':len(s.cfg['groups'][k]['units'])>1} for k in person['groups']}
            ids={i for g in groups.values() for i in g['units']}
            return self.data({'module':'yifang-staff-intake-v1','employee':user,'name':person['name'],'canReview':person.get('canReview') is True,'demo':not s.live,'groups':groups,'units':{i:s.cfg['units'][i]['name'] for i in ids},'corpId':s.cfg.get('corpId'),'agentId':s.cfg.get('agentId'),'sdk':SDK_URL if s.live else None})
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
            user=self.actor()
            if self.path=='/api/import':
                meta=json.loads(unquote(self.headers.get('X-File-Meta','')))
                require(isinstance(meta,dict),'选件信息无效')
                if s.live:require(meta.get('source')!='虚构样例','正式模式不接收演练样例')
                return self.data(s.store.receive(user,meta,self.payload(MAX_BYTES)))
            p=json.loads(self.payload(8192))
            if self.path=='/api/confirm':return self.data(s.store.confirm(p['id'],user,p['unit'],p['period']))
            if self.path=='/api/sign' and s.live:return self.data(s.wx.sign(p['kind'],p['url']))
            self.data({'error':'无此操作'},404)
        except PermissionError as e:self.data({'error':str(e)},403)
        except (ValueError,KeyError,TypeError) as e:self.data({'error':str(e)},400)
        except (sqlite3.Error,OSError):self.data({'error':'收件服务暂不可用，请稍后重试'},503)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--port',type=int,default=18846)
    ap.add_argument('--data-dir',type=Path)
    ap.add_argument('--live-config',type=Path)
    opt=ap.parse_args()
    os.umask(0o077)
    s=ThreadingHTTPServer(('127.0.0.1',opt.port),Handler)
    s.live=opt.live_config is not None
    s.cfg=json.loads(opt.live_config.read_text()) if s.live else DEMO
    s.origin=s.cfg['origin'] if s.live else 'http://127.0.0.1:'+str(s.server_port)
    if s.live:
        require(opt.data_dir and s.cfg.get('secret') and s.cfg.get('corpId') and s.cfg.get('agentId') and s.cfg.get('staff'),'请指定独立数据目录和自建应用配置')
        origin=urlsplit(s.origin)
        require(origin.scheme=='https' and origin.netloc and s.origin=='https://'+origin.netloc,'应用地址须为 HTTPS 域名')
        s.wx=WeCom(s.cfg)
    s.key=secrets.token_bytes(32)
    data=(opt.data_dir or ROOT/'sandbox-data')/('employee' if s.live else 'sandbox')
    s.store=Store(data,s.cfg,ROOT/'bin'/'ocr')
    print(s.origin,flush=True)
    s.serve_forever()

if __name__=='__main__':main()
