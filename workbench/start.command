#!/bin/zsh
set -eu
cd -- "${0:a:h}"
if ! curl -fsS --max-time 1 http://127.0.0.1:18738/health >/dev/null 2>&1; then
  python3 local_gateway.py &
fi
if ! curl -fsS --max-time 1 -X OPTIONS http://127.0.0.1:18737/read >/dev/null 2>&1; then
  mkdir -p bin
  if [[ ! -x bin/ocr || ocr.swift -nt bin/ocr ]]; then
    swiftc ocr.swift -o bin/ocr
  fi
  python3 ocr_server.py &
fi
if ! curl -fsS --max-time 1 http://127.0.0.1:18736/suite.html | grep -q 'suite.js'; then
  python3 -m http.server 18736 --bind 127.0.0.1 --directory dist &
  sleep 1
fi
open http://127.0.0.1:18736/suite.html
wait
