import json
import subprocess
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer

ROOT = Path(__file__).resolve().parent
ALLOWED = "http://127.0.0.1:18736"

class Handler(BaseHTTPRequestHandler):
    def respond(self, code, text):
        payload = json.dumps({"text": text}, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", ALLOWED)
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Yifang-Local")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.respond(200, "")

    def do_POST(self):
        if self.path != "/read" or self.headers.get("Origin") != ALLOWED or self.headers.get("X-Yifang-Local") != "1":
            return self.respond(403, "")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 1048576:
                return self.respond(413, "")
            with tempfile.NamedTemporaryFile() as source:
                source.write(self.rfile.read(size))
                source.flush()
                result = subprocess.run([str(ROOT / "bin" / "ocr"), source.name], capture_output=True, timeout=24)
            self.respond(200 if result.returncode == 0 else 422, result.stdout.decode(errors="replace")[:30000])
        except (OSError, ValueError, subprocess.TimeoutExpired):
            self.respond(503, "")

if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 18737), Handler).serve_forever()

