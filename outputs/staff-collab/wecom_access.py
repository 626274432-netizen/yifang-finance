import hashlib
import secrets
import threading
import time
import json
from urllib.parse import urlencode,urlsplit
from urllib.request import urlopen

class WeCom:
    def __init__(self,config):
        self.cfg=config
        self.cache={}
        self.lock=threading.RLock()

    def get(self,path,params):
        url='https://qyapi.weixin.qq.com/cgi-bin/'+path+'?'+urlencode(params)
        try:
            with urlopen(url,timeout=8) as response:
                data=json.load(response)
        except (OSError,ValueError) as e:
            raise ValueError('企微服务暂未连接，请稍后重试') from e
        if data.get('errcode',0):
            raise ValueError('企业微信返回错误码 '+str(data['errcode']))
        return data

    def credential(self,kind):
        with self.lock:
            cached,expiry=self.cache.get(kind,('',0))
            if time.monotonic()<expiry:return cached
            if kind=='token':
                data=self.get('gettoken',{'corpid':self.cfg['corpId'],'corpsecret':self.cfg['secret']})
                value=data['access_token']
            else:
                params={'access_token':self.credential('token')}
                path='get_jsapi_ticket'
                if kind=='agent':
                    path='ticket/get'
                    params['type']='agent_config'
                data=self.get(path,params)
                value=data['ticket']
            self.cache[kind]=value,time.monotonic()+max(0,int(data['expires_in'])-120)
            return value

    def member(self,code):
        result=self.get('auth/getuserinfo',{'access_token':self.credential('token'),'code':code})
        return result.get('userid','')

    def sign(self,kind,page):
        url=urlsplit(page)
        if kind not in ('corp','agent') or page!=self.cfg['origin']+'/intake' or url.fragment:
            raise ValueError('请选择应用的资料交接主页')
        nonce=secrets.token_hex(12)
        stamp=int(time.time())
        text='jsapi_ticket=%s&noncestr=%s&timestamp=%s&url=%s'%(self.credential(kind),nonce,stamp,page)
        return {'nonceStr':nonce,'timestamp':stamp,'signature':hashlib.sha1(text.encode()).hexdigest()}
