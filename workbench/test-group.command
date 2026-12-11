#!/bin/zsh
set -eu
cd -- "${0:a:h}"
runner="$PWD/private/runner"
archive="$PWD/private/archive"
if [[ ! -s "$archive/config.json" ]]; then
  print '本机尚未取得存档授权。未生成测试文件。'
  exit 1
fi
export LIMA_HOME="$HOME/.local/share/yifang-lima"
"$runner/bin/limactl" start --tty=false collect
for module in connections.py archive_worker.py archive_store.py archive_probe.py; do
  cp "$module" "$runner/collector/$module"
done
exec "$runner/bin/limactl" shell --workdir /tmp collect -- env PYTHONDONTWRITEBYTECODE=1 \
  python3 /opt/yifang/archive_probe.py --root /srv/yfarchive --host-root "$archive"
