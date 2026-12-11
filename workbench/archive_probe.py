"""Verify one newly sent file in the designated internal test group, without writing business data."""
import hashlib
import os
import secrets
import signal
import tempfile
import time
from pathlib import Path

from archive_store import settings
from archive_worker import CollectorError, FinanceSDK
from connections import ServiceError, WeCom, archive_seats


def newest_sequence(sdk, deadline):
    seq = 0
    while time.monotonic() < deadline:
        page = sdk.list(seq)
        if not page:
            return seq
        last = int(page[-1]['seq'])
        if last <= seq:
            raise CollectorError('企微返回了重复游标，请重新测试')
        seq = last
    raise CollectorError('尚未读到最新消息游标，未生成样张')


def is_sample(message, filename, size, start_ms):
    file = message.get('file') or {}
    return (message.get('action') == 'send' and message.get('msgtype') == 'file'
            and bool(message.get('roomid')) and message.get('msgtime', 0) >= start_ms
            and file.get('filename') == filename and file.get('filesize') == size)


def verify_sample(sdk, client, cfg, message, expected):
    room = client.call('msgaudit/groupchat/get', body={'roomid': message['roomid']}, config=cfg)
    members = {m['memberid'] for m in room['members']}
    if room.get('roomname') != '测试群' or len(members) != 3 or message['from'] not in members:
        raise CollectorError('企微返回的群名、成员数或发送人不符，已停止下载')
    data = sdk.media(message['file']['sdkfileid'])
    if data is None or hashlib.sha256(data).digest() != hashlib.sha256(expected).digest():
        raise CollectorError('收到的附件与本次样张不一致')


def probe(root, host_root):
    cfg = settings(root)
    corp_file = root / 'corp-id'
    if not cfg or not corp_file.exists() or cfg.get('corp_id') != corp_file.read_text().strip():
        raise CollectorError('等待本机存档授权，未生成或发送样张。')
    client = WeCom(root / 'config.json')
    if not archive_seats(client, cfg):
        raise CollectorError('本企业的存档生效成员数为零，未生成样张。')
    sdk = FinanceSDK(root, cfg)
    try:
        # Only look at sequence numbers to skip earlier encrypted events.
        seq = newest_sequence(sdk, time.monotonic() + 45)
        start_ms = int(time.time() * 1000)
        nonce = secrets.token_hex(12)
        filename = '收件联调-' + nonce + '.txt'
        expected = ('一方财务内部收件测试，无业务内容。\n' + nonce).encode()
        with tempfile.TemporaryDirectory(prefix='probe-', dir=root) as folder:
            path = Path(folder) / filename
            path.write_bytes(expected)
            print('请仅发送到已确认的三人「测试群」：', host_root / path.relative_to(root), flush=True)
            deadline = time.monotonic() + 150
            while time.monotonic() < deadline:
                page = sdk.list(seq)
                for row in page:
                    if int(row['seq']) <= seq:
                        raise CollectorError('企微返回了重复游标')
                    seq = int(row['seq'])
                    message = sdk.decrypt(row)
                    if is_sample(message, filename, len(expected), start_ms):
                        verify_sample(sdk, client, cfg, message, expected)
                        print('收到测试群原件，SHA-256 一致。')
                        return
                if not page:
                    time.sleep(2)
            raise CollectorError('等待超时，未取得测试群附件回执。')
    finally:
        sdk.close()


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--host-root', required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    def cancel(signum, _frame):
        raise SystemExit(128 + signum)
    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, cancel)
    try:
        probe(args.root, args.host_root)
    except (CollectorError, ServiceError) as error:
        raise SystemExit(str(error)) from None
