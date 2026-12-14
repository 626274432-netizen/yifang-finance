#!/bin/zsh
set -eu
cd -- "${0:A:h}"
origin="http://127.0.0.1:18847"
is_intake() {
  curl --noproxy '*' --max-time 1 -fsS "$origin/api/health" 2>/dev/null | python3 -c 'import json,sys; s=json.load(sys.stdin); sys.exit(0 if s.get("module")=="yifang-staff-collab-v1" and s.get("demo") is True and s.get("manualEnabled") is True and not s.get("localGroupTest") else 1)' 2>/dev/null
}
if is_intake; then
  open "$origin/intake"
  exit
fi
if [[ ! -x bin/ocr || "$(uname -m)" != arm64 ]]; then
  mkdir -p bin
  if ! swiftc ocr.swift -o bin/ocr; then
    echo '本机暂不能启用图片和 PDF 识别，可继续收件及人工认领。'
  fi
fi
python3 -B server.py --port 18847 &
service_pid=$!
for try_index in {1..30}; do
  if is_intake; then
    open "$origin/intake"
    echo '隔离协作台已启动。可保留本窗口，按 Control-C 停止本次服务。'
    trap 'kill "$service_pid" 2>/dev/null || true' INT TERM EXIT
    wait "$service_pid"
    exit
  fi
  if ! kill -0 "$service_pid" 2>/dev/null; then
    echo '隔离端口未能启动。请检查上面的提示。'
    exit 1
  fi
  sleep 0.25
done
kill "$service_pid" 2>/dev/null || true
exit 1
