"""Loopback services for the employee workbench."""
import base64
import binascii
import csv
import io
import json
import os
import secrets
import sqlite3
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from wecom_bridge import handle as wecom_bridge
from connections import ServiceError, WeCom, policy_updates

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "private"
DATA.mkdir(mode=0o700, exist_ok=True)
os.umask(0o077)
KEY = DATA / "staff.key"
if not KEY.exists():
    KEY.write_text(secrets.token_urlsafe(32))
STAFF = KEY.read_text().strip()
ORIGIN = "http://127.0.0.1:18736"
HOST = "127.0.0.1:18738"
wecom = WeCom(DATA / "wecom.json")
def connect():
    return sqlite3.connect(DATA / "portal.sqlite", timeout=10)
with connect() as con:
    con.executescript("""
    CREATE TABLE IF NOT EXISTS grants(token TEXT PRIMARY KEY,label TEXT NOT NULL,scope TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS incoming(id TEXT PRIMARY KEY,unit TEXT,payload TEXT);
    CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY,grantid TEXT,unit TEXT,payload TEXT);
    CREATE TABLE IF NOT EXISTS deliveries(report TEXT,grantid TEXT,unit TEXT,period TEXT,kind TEXT,body TEXT,posted INTEGER,confirmed INTEGER,PRIMARY KEY(report,grantid));
    """)
def xlsx(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as book:
        if sum(e.file_size for e in book.infolist()) > 15_000_000:
            raise ValueError("工作簿解压后过大")
        ns = {"x":"http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        strings = []
        epoch1904 = False
        if "xl/workbook.xml" in book.namelist():
            settings = ET.fromstring(book.read("xl/workbook.xml")).find("x:workbookPr", ns)
            epoch1904 = settings is not None and settings.get("date1904") in ("1", "true")
        if "xl/sharedStrings.xml" in book.namelist():
            for si in ET.fromstring(book.read("xl/sharedStrings.xml")):
                strings.append("".join(t.text or "" for t in si.findall(".//x:t",ns)))
        output = io.StringIO()
        writer = csv.writer(output)
        sheet = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
        for row in sheet.findall(".//x:sheetData/x:row",ns):
            values = [""]*6
            for cell in row.findall("x:c",ns):
                col = "".join(c for c in cell.get("r","") if c.isalpha())
                if col not in list("ABCDEF"):
                    continue
                val = cell.findtext("x:v","",ns)
                typ = cell.get("t")
                if typ=="s": val=strings[int(val)]
                if typ=="inlineStr": val="".join(t.text or "" for t in cell.findall(".//x:t",ns))
                if col=="E" and val.isdigit() and int(val)<200000:
                    from datetime import date,timedelta
                    epoch = date(1904,1,1) if epoch1904 else date(1899,12,30)
                    val=(epoch+timedelta(days=int(val))).isoformat()
                values[ord(col)-65]=val
            writer.writerow(values)
        return output.getvalue()

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass
    def senddata(self, status, data, mime="application/json; charset=utf-8"):
        raw=json.dumps(data,ensure_ascii=False).encode() if mime.startswith("application/json") else data
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Cache-Control","no-store")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Content-Type-Options","nosniff")
        if self.headers.get("Origin")==ORIGIN:
            self.send_header("Access-Control-Allow-Origin",ORIGIN)
            self.send_header("Access-Control-Allow-Headers","Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods","POST, OPTIONS")
        self.send_header("Content-Length",str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
    def do_OPTIONS(self):
        self.senddata(200,{})
    def do_GET(self):
        if self.headers.get("Host")==HOST and self.path=="/health":
            return self.senddata(200,{"service":"staff-workbench"})
        self.senddata(404,{})
    def do_POST(self):
        try:
            if self.headers.get("Host")!=HOST or not self.path.startswith("/staff/"):
                return self.senddata(404,{})
            token=self.headers.get("Authorization","").removeprefix("Bearer ")
            if self.headers.get("Origin")!=ORIGIN or not secrets.compare_digest(token,STAFF):
                return self.senddata(403,{"error":"需要工作人员接入密钥"})
            length=int(self.headers.get("Content-Length","0"))
            if not 0<length<2500000: return self.senddata(413,{"error":"请求过大"})
            req=json.loads(self.rfile.read(length))
            if not isinstance(req, dict): raise ValueError("格式错误")
            with connect() as conn:
                if self.path=="/staff/invoice":
                    conn.execute("BEGIN IMMEDIATE")
                if self.path=="/staff/status":
                    result={"ok":True}
                elif self.path.startswith("/staff/bridge-"):
                    result=wecom_bridge(wecom,self.path.removeprefix("/staff/bridge-"),req)
                elif self.path=="/staff/wecom-status":
                    config=wecom.settings()
                    result={"configured":bool(config), "members":list(config.get("members",{}))}
                elif self.path=="/staff/wecom-send":
                    result=wecom.send(req["employee"], req["text"])
                elif self.path=="/staff/receipts":
                    rows=conn.execute("select report,grantid,confirmed from deliveries where confirmed is not null")
                    result={"rows":[{"report":r,"grant":g,"at":t} for r,g,t in rows]}
                elif self.path=="/staff/policy":
                    result={"rows":policy_updates()}
                elif self.path=="/staff/incoming":
                    known=json.dumps(req.get("known",[]))
                    rows=conn.execute("select payload from incoming where id not in (select value from json_each(?)) order by rowid limit 8",(known,))
                    result={"rows":[json.loads(row[0]) for row in rows]}
                elif self.path=="/staff/xlsx":
                    result={"csv":xlsx(base64.b64decode(req["bytes"],validate=True))}
                elif self.path=="/staff/invoices":
                    result={"rows":[json.loads(row[0]) for row in conn.execute("select json_remove(payload,'$.file') from invoices order by rowid desc")]}
                elif self.path=="/staff/invoice":
                    row=conn.execute("select payload from invoices where id=?",(req["id"],)).fetchone()
                    if not row: raise ValueError()
                    item=json.loads(row[0])
                    status=req["status"]
                    if status not in ("已受理","待补资料","已交付发票") or item["status"] in ("已交付发票","已领取"): raise ValueError()
                    if status!="待补资料" and not str(req.get("basis","")).strip():
                        raise ServiceError("需填写合同或补充委托依据。")
                    item.update(status=status,note=str(req["note"])[:800],basis=str(req.get("basis",""))[:400])
                    if status=="已交付发票":
                        raw=base64.b64decode(req["file"],validate=True)
                        if not raw.startswith(b"%PDF-") or not req.get("number"):raise ValueError()
                        item.update(file=req["file"],number=req["number"])
                    conn.execute("update invoices set payload=? where id=?",(json.dumps(item),req["id"]))
                    result={"ok":True}
                else:return self.senddata(404,{})
            self.senddata(200,result)
        except ServiceError as err:
            self.senddata(400,{"error":str(err)})
        except (ValueError,KeyError,IndexError,TypeError,zipfile.BadZipFile,ET.ParseError,binascii.Error):
            self.senddata(400,{"error":"输入或工作簿格式不正确，请按样表重试"})
if __name__=="__main__":
    ThreadingHTTPServer(("127.0.0.1",18738),Handler).serve_forever()

