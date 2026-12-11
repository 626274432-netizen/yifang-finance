"""External services used by the employee workbench."""
import hashlib
import json
import re
import subprocess
import threading
import time
from html.parser import HTMLParser
from urllib.error import URLError
from urllib.parse import urlencode, urljoin
from urllib.request import Request, urlopen


POLICY_INDEX = "https://neimenggu.chinatax.gov.cn/zcwj/zxwj/"


class PolicyIndex(HTMLParser):
    def __init__(self):
        super().__init__()
        self.items = {}

    def handle_starttag(self, name, attrs):
        if name != "a":
            return
        anchor = dict(attrs)
        href = anchor.get("href") or ""
        title = (anchor.get("title") or "").strip()
        if title and re.fullmatch(r"(?:\./)?\d{6}/t\d{8}_\d+\.html", href):
            self.items[urljoin(POLICY_INDEX, href)] = title


def policy_updates():
    try:
        # Use the Mac's native HTTPS trust and proxy configuration.
        html = subprocess.run(
            ["curl", "-q", "--fail", "--silent", "--max-time", "12", POLICY_INDEX],
            check=True, capture_output=True, timeout=14,
        ).stdout.decode("utf-8")
    except (OSError, subprocess.SubprocessError, UnicodeError):
        raise ServiceError("暂时无法访问内蒙古税务局，原政策清单已保留。")
    index = PolicyIndex()
    index.feed(html)
    if not index.items:
        raise ServiceError("官网目录格式已变化，原政策清单已保留。")
    return [{"url": url, "name": name} for url, name in index.items.items()]


class ServiceError(Exception):
    pass


def archive_seats(client, config):
    if not config.get("secret"):
        raise ServiceError("本机还没有会话内容存档专用 Secret")
    reply = client.call("msgaudit/get_permit_user_list", body={}, config=config)
    if not isinstance(reply.get("ids"), list):
        raise ServiceError("企微未返回存档成员范围")
    return len(reply["ids"])


class WeCom:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.cached = ("", "", 0)

    def settings(self):
        if not self.path.exists():
            return {}
        try:
            config = json.loads(self.path.read_text())
            if not (config.get("corp_id") and config.get("secret") and int(config["agent_id"]) > 0
                    and isinstance(config.get("members", {}), dict)):
                raise ValueError()
            return config
        except (OSError, ValueError, KeyError, AttributeError, TypeError):
            raise ServiceError("企微服务端配置有误，请核对 wecom.json。")

    @staticmethod
    def request(endpoint, params, body=None):
        url = "https://qyapi.weixin.qq.com/cgi-bin/" + endpoint + "?" + urlencode(params)
        raw = None if body is None else json.dumps(body, ensure_ascii=False).encode()
        req = Request(url, data=raw, headers={"Content-Type":"application/json"})
        try:
            with urlopen(req, timeout=8) as response:
                return json.load(response)
        except (OSError, URLError, ValueError):
            raise ServiceError("企微请求未得到确认，请先核对网络和发送记录。")

    def send(self, employee, message):
        config = self.settings()
        if not config:
            raise ServiceError("尚未配置一方的企微自建应用。")
        member = config.get("members",{}).get(employee, "")
        if not isinstance(member, str) or not re.fullmatch(r"[A-Za-z0-9_.@-]{1,64}", member) or member.lower() == "@all":
            raise ServiceError("该岗位尚未绑定有效的单个企微成员。")
        if not isinstance(message, str) or not 0 < len(message.encode()) <= 1800:
            raise ServiceError("提醒正文为空或过长。")
        reply=self.call("message/send",body={
            "touser":member,"agentid":int(config["agent_id"]),"msgtype":"text","text":{"content":message},
            "enable_duplicate_check":1,"duplicate_check_interval":600})
        if reply.get("invaliduser") or reply.get("unlicenseduser"):
            raise ServiceError("企微未接收此成员的提醒，请核对应用可见范围。")
        return {"accepted":True,"msgid":reply.get("msgid","")}

    def call(self,endpoint,params=None,body=None,config=None):
        config=self.settings() if config is None else config
        if not config:raise ServiceError("缺少企微应用授权")
        identity=(config["corp_id"],hashlib.sha256(config["secret"].encode()).digest())
        with self.lock:
            for attempt in range(2):
                owner,token,expiry=self.cached
                if owner!=identity or time.monotonic()>=expiry:
                    reply=self.request("gettoken",{"corpid":config["corp_id"],"corpsecret":config["secret"]})
                    if reply.get("errcode") or not reply.get("access_token"):
                        raise ServiceError("企微获取令牌失败，错误码 "+str(reply.get("errcode")))
                    token=reply["access_token"]
                    self.cached=(identity,token,time.monotonic()+max(0,reply.get("expires_in",7200)-120))
                reply=self.request(endpoint,{**(params or {}),"access_token":token},body)
                if reply.get("errcode") in (40014,42001) and not attempt:
                    self.cached=("", "",0)
                    continue
                if reply.get("errcode")!=0:
                    raise ServiceError("企微 "+endpoint+" 错误码 "+str(reply.get("errcode")))
                return reply
