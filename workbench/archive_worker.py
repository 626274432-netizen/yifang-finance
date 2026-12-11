"""Pull group files with Tencent Finance SDK v4, on Linux. No plaintext chats are logged."""
import argparse
import base64
import ctypes as c
import hashlib
import json
import os
import platform
import subprocess
import time
from pathlib import Path
import archive_store as store

class CollectorError(Exception):
    pass

class FinanceSDK:
    def __init__(self,root,cfg):
        if platform.system()!='Linux':
            raise CollectorError('采集器需要 Linux 版官方 SDK v4')
        self.root=root
        self.keys=cfg['keys']
        self.lib=c.CDLL(str(root/'libWeWorkFinanceSdk_C.so'))
        ptr,txt,num=c.c_void_p,c.c_char_p,c.c_int
        signatures={
            'NewSdk':(ptr,[]),'DestroySdk':(None,[ptr]),'Init':(num,[ptr,txt,txt,txt]),
            'NewSlice':(ptr,[]),'FreeSlice':(None,[ptr]),'GetSliceLen':(num,[ptr]),
            'GetContentFromSlice':(ptr,[ptr]),'DecryptData':(num,[txt,txt,ptr]),
            'GetChatData':(num,[ptr,c.c_uint64,c.c_uint,txt,txt,num,ptr]),
            'NewMediaData':(ptr,[]),'FreeMediaData':(None,[ptr]),'IsMediaDataFinish':(num,[ptr]),
            'GetData':(ptr,[ptr]),'GetDataLen':(c.c_uint64,[ptr]),'GetOutIndexBuf':(ptr,[ptr]),
            'GetIndexLen':(c.c_uint64,[ptr]),'GetMediaData':(num,[ptr,txt,txt,txt,txt,num,ptr])}
        for name,(ret,args) in signatures.items():
            f=getattr(self.lib,name);f.restype=ret;f.argtypes=args
        self.sdk=self.lib.NewSdk()
        if not self.sdk:raise CollectorError('SDK 初始化失败')
        rc=self.lib.Init(self.sdk,cfg['corp_id'].encode(),cfg['secret'].encode(),b'')
        if rc:
            self.close()
            raise CollectorError(f'企微 Init 错误码 {rc}')

    def close(self):
        self.lib.DestroySdk(self.sdk)

    def json_call(self,name,*args):
        buf=self.lib.NewSlice()
        if not buf:raise CollectorError('SDK 分配失败')
        try:
            code=getattr(self.lib,name)(*args,buf)
            if code:raise CollectorError(f'企微 {name} 错误码 {code}')
            data=json.loads(c.string_at(self.lib.GetContentFromSlice(buf),self.lib.GetSliceLen(buf)))
            if data.get('errcode'):raise CollectorError(f"企微 {name} 错误码 {data['errcode']}")
            return data
        finally:self.lib.FreeSlice(buf)

    def list(self,seq):
        return self.json_call('GetChatData',self.sdk,seq,50,b'',b'',15)['chatdata']

    def decrypt(self,row):
        version=str(row['publickey_ver'])
        filename=self.keys.get(version)
        if not filename or Path(filename).name!=filename:raise CollectorError('缺少存档私钥版本 '+version)
        key=subprocess.run(['openssl','pkeyutl','-decrypt','-inkey',str(self.root/filename),
                            '-pkeyopt','rsa_padding_mode:pkcs1'],input=base64.b64decode(row['encrypt_random_key'],validate=True),
                           capture_output=True,timeout=8)
        if key.returncode:raise CollectorError('存档私钥版本不匹配 '+version)
        return self.json_call('DecryptData',key.stdout,row['encrypt_chat_msg'].encode())

    def media(self,ident):
        index=b'';parts=bytearray()
        while True:
            buf=self.lib.NewMediaData()
            if not buf:raise CollectorError('SDK 媒体分配失败')
            try:
                rc=self.lib.GetMediaData(self.sdk,index,ident.encode(),b'',b'',15,buf)
                if rc:raise CollectorError(f'企微 GetMediaData 错误码 {rc}')
                size=self.lib.GetDataLen(buf)
                if len(parts)+size>store.MAX_FILE:return None
                parts.extend(c.string_at(self.lib.GetData(buf),size))
                if self.lib.IsMediaDataFinish(buf):return bytes(parts)
                nxt=c.string_at(self.lib.GetOutIndexBuf(buf),self.lib.GetIndexLen(buf))
                if not nxt or nxt==index:raise CollectorError('企微媒体分片游标异常')
                index=nxt
            finally:self.lib.FreeMediaData(buf)

def collect(root,corp,sdk):
    with store.database(root) as con:
        rooms={r[0] for r in con.execute('SELECT room FROM rooms WHERE corp=?',(corp,))}
        if not rooms:raise CollectorError('请先绑定试点客户群')
        previous=con.execute('SELECT seq FROM progress WHERE corp=?',(corp,)).fetchone()
        seq=previous[0] if previous else 0
    rows=sdk.list(seq)
    for row in rows:
        new=int(row['seq'])
        if new<=seq:raise CollectorError('企微返回无效的消息序号')
        message=sdk.decrypt(row)
        typ=message.get('msgtype')
        attachment=None
        if message.get('action')=='send' and message.get('roomid') in rooms and typ in ('file','image'):
            info=message[typ]
            name=Path(info.get('filename') or ('群图片-'+str(new)+'.jpg')).name
            content=None if int(info.get('filesize',0))>store.MAX_FILE else sdk.media(info['sdkfileid'])
            problem='原件超过 32 MiB，请人工交接' if content is None else ''
            if content is not None:
                if not content or ('filesize' in info and len(content)!=int(info['filesize'])):raise CollectorError('原件大小校验未通过')
                if info.get('md5sum') and hashlib.md5(content).hexdigest()!=info['md5sum'].lower():raise CollectorError('原件完整性校验未通过')
            attachment=(name,content or b'',problem)
        with store.database(root) as con:
            if attachment and con.execute('SELECT 1 FROM rooms WHERE corp=? AND room=?',(corp,message['roomid'])).fetchone():
                store.save_attachment(con,corp,new,message,*attachment)
            con.execute("""INSERT INTO progress VALUES(?,?,?,NULL) ON CONFLICT(corp) DO UPDATE SET
              seq=max(seq,excluded.seq),checked=excluded.checked,error=NULL""",(corp,new,int(time.time())))
        seq=new
    with store.database(root) as con:
        con.execute("""INSERT INTO progress VALUES(?,?,?,NULL) ON CONFLICT(corp) DO UPDATE SET
           checked=excluded.checked,error=NULL""",(corp,seq,int(time.time())))
    return len(rows)

def main():
    import fcntl
    args=argparse.ArgumentParser();args.add_argument('--root',type=Path,default=store.ROOT);args.add_argument('--once',action='store_true');opt=args.parse_args()
    root=opt.root.resolve();os.umask(0o077)
    root.mkdir(exist_ok=True,parents=True)
    lock=(root/'worker.lock').open('a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    while True:
        cfg=store.settings(root);corp=cfg.get('corp_id','');delay=30
        try:
            if not corp:raise CollectorError('请先配置企业会话存档授权')
            sdk=FinanceSDK(root,cfg)
            try:delay=1 if collect(root,corp,sdk)==50 else 30
            finally:sdk.close()
        except Exception as e:
            reason=str(e) if isinstance(e,CollectorError) else '采集失败，请核对 SDK、密钥文件及网络'
            with store.database(root) as con:
                con.execute("""INSERT INTO progress VALUES(?,0,?,?) ON CONFLICT(corp) DO UPDATE SET checked=excluded.checked,error=excluded.error""",(corp,int(time.time()),reason))
            if opt.once:raise SystemExit(reason)
        if opt.once:return
        time.sleep(delay)
if __name__=='__main__':main()
