"""Prepare a public key or enter archive authorization in the local terminal."""
import argparse
import getpass
import os
import re
import shutil
import subprocess
import shlex
from pathlib import Path
import archive_store as store
from wecom_bridge import atomic
from connections import WeCom, ServiceError, archive_seats

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--new-public-key',action='store_true')
    opts=parser.parse_args();os.umask(0o077)
    folder=store.ROOT;folder.mkdir(mode=0o700,exist_ok=True,parents=True)
    key=folder/'new-private.pem';public=folder/'new-public.pem'
    if opts.new_public_key:
        if not key.exists() and public.exists():
            raise SystemExit('已有公钥但未找到原私钥，请先核实原密钥位置。')
        if not key.exists():
            subprocess.run(['openssl','genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:2048','-out',str(key)],check=True)
        subprocess.run(['openssl','pkey','-in',str(key),'-pubout','-out',str(public)],check=True)
        print('仅首次配置时向企微提供本公钥。已有公钥请沿用现有版本。',public)
        return
    known=folder/'corp-id'
    corp=known.read_text().strip() if known.is_file() else input('企业 CorpID：').strip()
    cfg=store.settings()
    if not corp or cfg and cfg['corp_id']!=corp:raise SystemExit('企业不匹配')
    secret=getpass.getpass('会话内容存档专用 Secret（输入隐藏）：').strip()
    try:
        seats=archive_seats(WeCom(folder/'config.json'),{'corp_id':corp,'secret':secret})
    except ServiceError as exc:
        raise SystemExit(str(exc)) from None
    print('企微已验证存档授权，当前生效成员数：',seats)
    ver=input('管理后台显示的公钥版本号：').strip()
    entry=input('若后台已登记本机 new-public.pem，请回车；已有密钥请将匹配的私钥文件拖入此窗口：').strip()
    path=Path(entry).expanduser() if entry else key
    if entry and not path.is_file():
        parts=shlex.split(entry)
        if len(parts)==1:path=Path(parts[0]).expanduser()
    if not secret or not re.fullmatch('[1-9][0-9]*',ver) or not path.is_file():raise SystemExit('授权信息未填齐')
    subprocess.run(['openssl','rsa','-check','-noout','-in',str(path)],stdout=subprocess.DEVNULL,check=True)
    target=folder/('rsa-v'+ver+'.pem')
    if target.exists() and target.read_bytes()!=path.read_bytes():raise SystemExit('该版本已有不同密钥，请核对版本')
    if not target.exists():shutil.copyfile(path,target)
    atomic(folder/'config.json',{'corp_id':corp,'secret':secret,'keys':{**cfg.get('keys',{}),ver:target.name}})
    print('本机已保存，附件解密和收件仍需通过测试群实测。')
if __name__=='__main__':main()
