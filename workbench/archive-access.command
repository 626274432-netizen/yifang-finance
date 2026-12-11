#!/bin/zsh
set -eu
cd -- "${0:a:h}"
export PYTHONDONTWRITEBYTECODE=1
print '一方财务 · 会话内容存档授权'
print '请使用企微管理后台「会话内容存档」的专用 Secret。此操作不会发送群消息。'
python3 archive_setup.py
