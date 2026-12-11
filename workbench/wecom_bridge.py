"""Staff-authenticated WeCom setup, read-only group lookup and retrieval of captured files."""
import json
import os
import re
import tempfile
from pathlib import Path
import archive_store as store
from connections import ServiceError, archive_seats

def atomic(path,data):
    fd,part=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,'w') as f:json.dump(data,f,ensure_ascii=False)
        os.replace(part,path)
    finally:
        if os.path.exists(part):os.unlink(part)

def active_corp(app):
    path=app.path.parent/'archive'/'corp-id'
    local=path.read_text().strip() if path.is_file() else ''
    cfg=app.settings()
    if local and cfg and local!=cfg['corp_id']:raise ServiceError('本机应用与试点企业不一致')
    return local or cfg.get('corp_id') or store.settings().get('corp_id','')

def handle(app,action,request):
    corp=active_corp(app)
    if action=='setup':
        cfg={'corp_id':request['corp'].strip(),'agent_id':int(request['agent']),
             'secret':request['secret'].strip(),'members':request.get('members',{})}
        if not cfg['corp_id'] or (corp and cfg['corp_id']!=corp) or cfg['agent_id']<=0 or not cfg['secret']:
            raise ServiceError('请核对本企业的 CorpID、AgentID 和应用 Secret')
        if not isinstance(cfg['members'],dict) or any(not isinstance(v,str) or not re.fullmatch(r'[A-Za-z0-9_@.\-]{1,64}',v) or v.lower()=='@all' for v in cfg['members'].values()):
            raise ServiceError('成员映射须为单个 UserID')
        res=app.call('agent/get',{'agentid':cfg['agent_id']},config=cfg)
        if int(res['agentid'])!=cfg['agent_id']:raise ServiceError('应用身份校验未通过')
        atomic(app.path,cfg)
        return {'app':res['name']}
    if action=='info':
        with store.database() as con:
            return {**store.state(con,corp),'corp':corp,'app':bool(app.settings())}
    if action=='verify':
        cfg=app.settings()
        if not cfg:raise ServiceError('请先配置员工应用')
        return {'name':app.call('agent/get',{'agentid':cfg['agent_id']})['name']}
    if action=='verify-archive':
        cfg=store.settings()
        if not corp or cfg.get('corp_id')!=corp:
            raise ServiceError('请在本机完成本企业的存档授权登记')
        return {'members':archive_seats(app,cfg)}
    if action=='groups':
        data=app.call('externalcontact/groupchat/list',body={'limit':20,'cursor':str(request.get('cursor',''))})
        return {'rooms':[r['chat_id'] for r in data['group_chat_list']],'next':data.get('next_cursor','')}
    if action in ('group','bind'):
        room=request['room']
        if not isinstance(room,str) or not 1<=len(room)<=160:raise ServiceError('群 ID 格式有误')
        detail=app.call('externalcontact/groupchat/get',body={'chat_id':room})['group_chat']
        if detail.get('chat_id')!=room:raise ServiceError('企微返回的群与所选群不一致')
        if action=='group':return {'name':detail.get('name',''),'owner':detail['owner']}
        group=request['group'].strip()
        if not group or len(group)>220:raise ValueError()
        with store.database() as con:
            prev=con.execute('SELECT service_group FROM rooms WHERE corp=? AND room=?',(corp,room)).fetchone()
            if prev and prev[0]!=group:raise ServiceError('该企微群已绑定其他本地服务群，须先复核历史归属')
            con.execute('INSERT OR IGNORE INTO rooms VALUES(?,?,?)',(corp,room,group))
        return {'ok':True}
    with store.database() as con:
        if action=='queue':return {'rows':store.read_queue(con,corp,request.get('after',0)),'corp':corp}
        if action=='file':return store.read_file(con,corp,request['id'])
    raise ServiceError('未知企微接口')
