#!/bin/zsh
set -eu
cd -- "${0:A:h}"
umask 077
origin="http://127.0.0.1:18849"
if curl --noproxy '*' --max-time 1 -fsS "$origin/api/health" 2>/dev/null | python3 -c 'import json,sys; s=json.load(sys.stdin); sys.exit(0 if s.get("module")=="yifang-staff-collab-v1" and s.get("demo") and s.get("manualEnabled") and s.get("customerTrial") else 1)' 2>/dev/null; then
  open "$origin/intake"
  exit
fi
if [[ ! -x bin/ocr || "$(uname -m)" != arm64 ]]; then
  mkdir -p bin
  if ! swiftc ocr.swift -o bin/ocr; then
    echo '可继续手动录入及认领，当前未启用图片和 PDF 识别。'
  fi
fi
exec python3 -B server.py --port 18849 --customer-trial --open-browser
