"""晨风塔罗。日记仅写入本机，用户可临时开启局域网访问。"""

import argparse
from contextlib import closing
import datetime as dt
from http import cookies
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
from threading import Lock, Thread
from urllib.parse import parse_qs, unquote, urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
PORT = 47281
CARD = re.compile(r'M(?:[01][0-9]|2[01])|[WCSP](?:0[1-9]|1[0-4])')
ENTRY = re.compile(r'/api/entries/([0-9]{4}-[0-9]{2}-[0-9]{2})')
SPREAD_ITEM = re.compile(r'/api/(?:(?:spreads|templates)/[0-9a-f]{32}|insights/(?:' + CARD.pattern + r')-[01])')
FIELDS = ('card', 'reversed', 'events', 'reflection')
COLLECTIONS = ('entries', 'spreads', 'templates', 'insights')


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds')


class Conflict(Exception):
    pass


def checked_text(value, limit, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError('请检查记录中的文字和字数。')
    value.encode('utf-8')
    return value


def checked_date(day):
    if not isinstance(day, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', day):
        raise ValueError('请选择有效日期。')
    try:
        dt.date.fromisoformat(day)
    except ValueError:
        raise ValueError('请选择有效日期。') from None


def checked_entry(data):
    if (not isinstance(data.get('card'), str) or not CARD.fullmatch(data['card'])
            or type(data.get('reversed')) is not bool):
        raise ValueError('请选择有效的牌和方向。')
    for key in ('events', 'reflection'):
        checked_text(data.get(key), 50000)
    fields = {key: data[key] for key in FIELDS}
    morning = checked_text(data.get('morning', ''), 10000)
    verdict = data.get('verdict', '')
    pinned = data.get('pinned', False)
    if verdict not in ('', 'match', 'unclear', 'miss') or type(pinned) is not bool:
        raise ValueError('请检查对照结果和收藏状态。')
    # Missing optional fields and cleared fields represent the same entry.
    if morning:
        fields['morning'] = morning
    if verdict:
        fields['verdict'] = verdict
    if pinned:
        fields['pinned'] = pinned
    return fields


def checked_insight(data):
    return dict(summary=checked_text(data.get('summary'), 10000),
                keywords=checked_text(data.get('keywords'), 200))


def checked_layout(value):
    if not isinstance(value, dict):
        raise ValueError('请指定牌阵。')
    name = checked_text(value.get('name'), 32, required=True)
    positions = value.get('positions')
    if not isinstance(positions, list) or not 1 <= len(positions) <= 15:
        raise ValueError('牌阵需要 1 至 15 个牌位。')
    slots, used = [], set()
    for position in positions:
        if not isinstance(position, dict):
            raise ValueError('请检查牌位。')
        x, y = position.get('x'), position.get('y')
        if not all(type(n) is int and 0 <= n <= 6 for n in (x, y)) or (x, y) in used:
            raise ValueError('牌位不能重叠或超出范围。')
        used.add((x, y))
        slots.append(dict(label=checked_text(position.get('label'), 24, required=True), x=x, y=y))
    return dict(name=name, positions=slots)


def checked_spread(data):
    layout = checked_layout(data.get('layout'))
    querent = data.get('querent', '')
    if not isinstance(querent, str) or re.search(r'[\r\n\u2028\u2029\x00]', querent):
        raise ValueError('问卜人姓名须为单行文字。')
    querent = checked_text(querent.strip(), 80)
    time = data.get('time')
    if not isinstance(time, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}', time):
        raise ValueError('请选择有效的牌阵时间。')
    try:
        dt.datetime.fromisoformat(time)
    except ValueError:
        raise ValueError('请选择有效的牌阵时间。') from None
    values = data.get('cards')
    if not isinstance(values, list) or len(values) != len(layout['positions']):
        raise ValueError('请检查牌位数量。')
    used = set()

    def take(item):
        if (not isinstance(item, dict) or not isinstance(item.get('card'), str)
                or not CARD.fullmatch(item['card']) or type(item.get('reversed')) is not bool
                or item['card'] in used):
            raise ValueError('请检查牌面和方向，同一张牌只能出现一次。')
        used.add(item['card'])
        return dict(card=item['card'], reversed=item['reversed'])

    cards = [take(item) if item is not None else None for item in values]
    extras = data.get('clarifiers', [])
    if not isinstance(extras, list) or len(extras) > 78 - len(cards) or (extras and not used):
        raise ValueError('请先抽出主牌，并为剩余牌位预留足够的牌。')
    clarifiers = []
    for item in extras:
        if not isinstance(item, dict) or set(item) != {'slot', 'card', 'reversed'}:
            raise ValueError('请检查补牌的牌面、方向和对应牌位。')
        slot = item['slot']
        if slot is not None and (type(slot) is not int or not 0 <= slot < len(cards) or not cards[slot]):
            raise ValueError('请选择已有主牌的牌位，或为整个牌阵补牌。')
        clarifiers.append(dict(slot=slot, **take(item)))
    hidden = data.get('concealed', [])
    if not isinstance(hidden, list) or len(hidden) > len(cards):
        raise ValueError('请检查待翻开的牌数。')
    concealed = []
    for item in hidden:
        if not isinstance(item, dict) or set(item) != {'slot', 'card', 'reversed'}:
            raise ValueError('请检查待翻开的牌面、方向和对应牌位。')
        slot = item['slot']
        if (type(slot) is not int or not 0 <= slot < len(cards) or cards[slot] is not None
                or (concealed and concealed[-1]['slot'] >= slot)):
            raise ValueError('待翻开的牌须按牌位顺序排列，不能覆盖已有牌面。')
        concealed.append(dict(slot=slot, **take(item)))
    fields = dict(question=checked_text(data.get('question'), 500), time=time,
                  notes=checked_text(data.get('notes'), 10000), layout=layout, cards=cards)
    if querent:
        fields['querent'] = querent
    if clarifiers:
        fields['clarifiers'] = clarifiers
    if concealed:
        fields['concealed'] = concealed
    return fields


VALIDATORS = dict(entries=checked_entry, spreads=checked_spread, templates=checked_layout,
                  insights=checked_insight)


def backup_rows(data):
    version = data.get('schemaVersion', 1)
    if (data.get('name') != '晨风塔罗' or type(version) is not int or version not in (1, 2)
            or not isinstance(data.get('entries'), list)):
        raise ValueError('请选择晨风塔罗导出的日记文件。')
    result = {}
    for collection in COLLECTIONS:
        rows = data.get(collection, [])
        if not isinstance(rows, list):
            raise ValueError('备份中的记录格式有误。')
        for row in rows:
            if not isinstance(row, dict) or row.get('deleted', False) is not False:
                raise ValueError('备份中含有无效或已删除的记录。')
            item_id = row.get('date' if collection == 'entries' else 'id')
            if collection == 'entries':
                checked_date(item_id)
            elif not isinstance(item_id, str) or not SPREAD_ITEM.fullmatch('/api/' + collection + '/' + item_id):
                raise ValueError('备份中有无法识别的记录编号。')
            key = collection, item_id
            if key in result:
                raise ValueError('备份中有重复的日期或记录编号。')
            result[key] = VALIDATORS[collection](row)
    return result


class Journal:
    """Append-only revisions keep the previous contents, including after deletion."""

    def __init__(self, directory):
        directory.mkdir(mode=0o700, exist_ok=True, parents=True)
        self.path = directory / 'journal.sqlite3'
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            version = db.execute('PRAGMA user_version').fetchone()[0]
            if version == 0:
                db.execute('''CREATE TABLE revisions(
                    date TEXT NOT NULL, rev INTEGER NOT NULL, value TEXT,
                    updated TEXT NOT NULL, PRIMARY KEY (date, rev)
                )''')
            if version in (0, 1):
                db.execute('''CREATE TABLE spread_revisions(
                    collection TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL,
                    value TEXT, updated TEXT NOT NULL, PRIMARY KEY (collection, id, rev)
                )''')
                db.execute('PRAGMA user_version=2')
            elif version != 2:
                raise RuntimeError('日记已由更新的版本保存，请使用新版本打开。')
            db.execute('CREATE TABLE IF NOT EXISTS import_snapshot (id INTEGER PRIMARY KEY, value TEXT NOT NULL)')

    @staticmethod
    def _append(db, day, rev, fields):
        stamp = now()
        payload = (dict(fields, date=day, rev=rev, updatedAt=stamp)
                   if fields is not None else None)
        db.execute('INSERT INTO revisions VALUES (?,?,?,?)',
                   (day, rev, json.dumps(payload, ensure_ascii=False) if payload else None, stamp))
        return payload or dict(date=day, rev=rev, deleted=True, updatedAt=stamp)

    @staticmethod
    def _state(db, include_deleted=False):
        state = {kind: {} for kind in COLLECTIONS}
        rows = db.execute('''SELECT 'entries', date, value FROM revisions JOIN
            (SELECT date, MAX(rev) AS rev FROM revisions GROUP BY date) USING(date, rev)
            UNION ALL SELECT collection, id, value FROM spread_revisions JOIN
            (SELECT collection, id, MAX(rev) AS rev FROM spread_revisions GROUP BY collection, id)
            USING(collection, id, rev)''')
        for collection, item_id, value in rows:
            if value is not None or include_deleted:
                state[collection][item_id] = json.loads(value) if value is not None else None
        return state

    def state(self):
        with closing(sqlite3.connect(self.path)) as db:
            return self._state(db)

    def preview_import(self, data):
        rows = backup_rows(data)
        with closing(sqlite3.connect(self.path)) as db:
            state = self._state(db, include_deleted=True)
        result = []
        for (kind, item_id), value in rows.items():
            current = state[kind].get(item_id)
            if item_id not in state[kind]:
                status = 'add'
            elif current is None:
                status = 'deleted'
            else:
                status = 'same' if VALIDATORS[kind](current) == value else 'different'
            result.append(dict(kind=kind, id=item_id, value=value, status=status))
        return result

    def import_missing(self, data):
        rows = backup_rows(data)
        if not rows:
            raise ValueError('没有要补入的记录。')
        # Revalidate the entire proposed set under the write lock. A new edit
        # or deletion since preview invalidates the proposal, never the diary.
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            state = self._state(db, include_deleted=True)
            if any(item_id in state[kind] for kind, item_id in rows):
                raise Conflict(None)
            snapshot = {kind: [r for r in items.values() if r] for kind, items in state.items()}
            snapshot.update(name='晨风塔罗', schemaVersion=2, exportedAt=now())
            db.execute('INSERT OR REPLACE INTO import_snapshot VALUES (1,?)',
                       (json.dumps(snapshot, ensure_ascii=False),))
            for (kind, item_id), fields in rows.items():
                if kind == 'entries':
                    self._append(db, item_id, 1, fields)
                else:
                    self._append_item(db, kind, item_id, 1, fields)
            return dict(count=len(rows))

    def previous_import(self, check_only=False):
        with closing(sqlite3.connect(self.path)) as db:
            if check_only:
                return db.execute('SELECT 1 FROM import_snapshot WHERE id=1').fetchone() is not None
            row = db.execute('SELECT value FROM import_snapshot WHERE id=1').fetchone()
            return json.loads(row[0]) if row else None

    def entries(self):
        return self.state()['entries']

    def save_spread_item(self, collection, item_id, data, delete=False):
        expected = data.get('rev')
        if (not SPREAD_ITEM.fullmatch('/api/' + collection + '/' + item_id)
                or data.get('id', item_id) != item_id or type(expected) is not int or expected < 0):
            raise ValueError('记录的编号或版本无效，请重新载入。')
        fields = None if delete else VALIDATORS[collection](data)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT rev, value FROM spread_revisions WHERE collection=? AND id=? '
                             'ORDER BY rev DESC LIMIT 1', (collection, item_id)).fetchone()
            last = row[0] if row else 0
            current = json.loads(row[1]) if row and row[1] else None
            if expected != (last if current else 0) or (delete and not current):
                raise Conflict(current)
            if current and fields:
                if collection == 'spreads':
                    # Older editors omit optional fields. Recheck inherited cards
                    # against the edited spread, including their original targets.
                    if 'querent' not in data and current.get('querent'):
                        fields['querent'] = current['querent']
                    if 'clarifiers' not in data and current.get('clarifiers'):
                        for extra in current['clarifiers']:
                            slot = extra['slot']
                            if slot is not None and (slot >= len(fields['cards']) or not fields['cards'][slot]
                                                     or fields['cards'][slot]['card'] != current['cards'][slot]['card']):
                                raise ValueError('原牌位已有补牌，请重新打开牌阵后操作。')
                        fields['clarifiers'] = current['clarifiers']
                    if 'concealed' not in data and current.get('concealed'):
                        fields['concealed'] = current['concealed']
                    if 'clarifiers' not in data or 'concealed' not in data:
                        fields = checked_spread(fields)
                if VALIDATORS[collection](current) == fields:
                    return current
            return self._append_item(db, collection, item_id, last + 1, fields)

    @staticmethod
    def _append_item(db, collection, item_id, rev, fields):
        result = dict(id=item_id, rev=rev, updatedAt=now())
        result.update(fields if fields else dict(deleted=True))
        db.execute('INSERT INTO spread_revisions VALUES (?,?,?,?,?)',
                   (collection, item_id, rev, json.dumps(result, ensure_ascii=False)
                    if fields else None, result['updatedAt']))
        return result

    def save(self, day, data, delete=False):
        checked_date(day)
        expected = data.get('rev')
        if type(expected) is not int or expected < 0 or data.get('date', day) != day:
            raise ValueError('记录的日期或版本无效，请重新载入。')
        fields = None if delete else checked_entry(data)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT rev, value FROM revisions WHERE date=? '
                             'ORDER BY rev DESC LIMIT 1', (day,)).fetchone()
            last = row[0] if row else 0
            current = json.loads(row[1]) if row and row[1] else None
            if expected != (last if current else 0) or (delete and not current):
                raise Conflict(current)
            if current and fields and checked_entry(current) == fields:
                return current
            return self._append(db, day, last + 1, fields)


def limited_subnet(addr, mask):
    # Even if a corporate network is very broad, only accept at most one /24.
    net = ipaddress.ip_network((addr, mask), strict=False)
    return ipaddress.ip_network((addr, max(net.prefixlen, 24)), strict=False)


def lan_interface():
    # Use a specific Ethernet/Wi-Fi interface, not a wildcard or VPN tunnel.
    if sys.platform == 'darwin':
        interfaces = subprocess.run(['/sbin/ifconfig', '-a'], check=True,
                                    capture_output=True, timeout=3, text=True).stdout
        for block in re.split(r'(?m)(?=^[a-zA-Z0-9]+:)', interfaces):
            if not re.match(r'en[0-9]+:', block) or 'status: active' not in block:
                continue
            found = re.search(r'\binet ([\d.]+) netmask (0x[\da-f]+)', block)
            if found:
                addr, bits = found.groups()
                ip = ipaddress.ip_address(addr)
                if not (ip.is_loopback or ip.is_unspecified or ip.is_link_local or ip.is_multicast):
                    mask = str(ipaddress.IPv4Address(int(bits, 16)))
                    return addr, limited_subnet(addr, mask)
    else:
        for addr in socket.gethostbyname_ex(socket.gethostname())[2]:
            ip = ipaddress.ip_address(addr)
            if ip.is_private and not (ip.is_unspecified or ip.is_loopback or ip.is_link_local):
                return addr, limited_subnet(addr, 24)
    raise OSError('no local network')


class Listener(ThreadingHTTPServer):
    def __init__(self, addr, service, network=None):
        self.service = service
        self.network = network
        self.local = network is None
        self.key = secrets.token_urlsafe(32)
        self.session = secrets.token_urlsafe(32)
        super().__init__(addr, Handler)
        host, port = self.server_address
        self.url = 'http://%s:%s/' % (host, port)
        self.hosts = {f'{host}:{port}'}
        if self.local:
            self.hosts.add(f'localhost:{port}')

    def verify_request(self, request, client_address):
        request.settimeout(15)
        return self.local or ipaddress.ip_address(client_address[0]) in self.network


class Service:
    def __init__(self, port, directory, web=WEB):
        self.web = web.resolve()
        self.directory = directory.resolve()
        if self.directory.is_relative_to(self.web):
            raise ValueError('请把日记文件夹放在 web 目录外。')
        self.lock = Lock()
        self.phone = None
        self.desktop = Listener(('127.0.0.1', port), self)
        try:
            self.journal = Journal(self.directory)
        except Exception:
            self.desktop.server_close()
            raise

    def phone_url(self):
        phone = self.phone
        return phone.url + '?key=' + phone.key if phone else None

    def share(self, enabled):
        with self.lock:
            if not enabled and self.phone:
                phone, self.phone = self.phone, None
                phone.shutdown()
                phone.server_close()
            if enabled and not self.phone:
                addr, network = lan_interface()
                phone = Listener((addr, 0), self, network)
                self.phone = phone
                Thread(target=phone.serve_forever, daemon=True).start()
            return self.phone_url()

    def close(self):
        self.share(False)
        self.desktop.server_close()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # A pairing URL is a bearer secret. Never log requests.
        pass

    def reply(self, status, content, mime='application/json; charset=utf-8',
              extra=None, cache='no-store'):
        if not isinstance(content, bytes):
            content = json.dumps(content, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', cache)
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(content)

    def error(self, code, text):
        self.reply(code, dict(error=text))

    def authenticated(self, target):
        s = self.server
        if s.local:
            return True
        if s is not s.service.phone:
            self.error(403, '电脑端已关闭手机连接。')
            return False
        key = parse_qs(target.query).get('key', [''])[0]
        if (self.command == 'GET' and target.path == '/' and key.isascii()
                and secrets.compare_digest(key, s.key)):
            self.reply(303, b'', extra={
                'Location': '/', 'Set-Cookie': 'morning=' + s.session +
                '; HttpOnly; SameSite=Lax; Path=/'})
            return False
        jar = cookies.SimpleCookie()
        try:
            jar.load(self.headers.get('Cookie', ''))
        except cookies.CookieError:
            pass
        token = jar['morning'].value if 'morning' in jar else ''
        if token.isascii() and secrets.compare_digest(token, s.session):
            return True
        self.error(401, '请在电脑端重新获取手机连接。')
        return False

    def static(self, path):
        base = self.server.service.web
        name = unquote(path).lstrip('/') or 'index.html'
        if not name or any(p.startswith('.') for p in Path(name).parts):
            return self.error(404, '文件不存在。')
        asset = (base / name).resolve()
        if not asset.is_relative_to(base) or not asset.is_file():
            return self.error(404, '文件不存在。')
        mime = {'webp': 'image/webp', 'js': 'text/javascript'}.get(asset.suffix[1:].lower())
        mime = mime or mimetypes.guess_type(asset.name)[0] or 'application/octet-stream'
        if mime.startswith('text/') or mime == 'application/javascript':
            mime += '; charset=utf-8'
        self.reply(200, asset.read_bytes(), mime,
                   cache='private, max-age=3600' if mime.startswith('image/') else 'no-cache')

    def dispatch(self):
        server, service = self.server, self.server.service
        host = self.headers.get('Host')
        if (host not in server.hosts or len(self.headers.get_all('Host', [])) != 1
                or self.headers.get('Origin') not in (None, 'http://' + host)):
            return self.error(403, '请从晨风页面访问。')
        target = urlsplit(self.path)
        if target.netloc or target.scheme or not self.authenticated(target):
            return
        path = target.path
        if path.startswith('/api/backup/') and not server.local:
            return self.error(403, '请在电脑端管理备份。')
        if self.command in ('GET', 'HEAD'):
            if path == '/api/state':
                return self.reply(200, dict(service.journal.state(), local=server.local,
                                            phoneUrl=service.phone_url() if server.local else None))
            if path == '/api/health' and server.local:
                return self.reply(200, dict(service='morning-wind-journal'))
            if path in ('/api/backup/previous', '/api/backup/available'):
                return self.reply(200, service.journal.previous_import(path.endswith('/available')))
            return self.static(path)
        if (self.headers.get_content_type() != 'application/json'
                or self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none')
                or self.headers.get('Transfer-Encoding')):
            return self.error(403, '只能在晨风页面内修改日记。')
        length = int(self.headers.get('Content-Length', '0'))
        backup = self.command == 'POST' and path in ('/api/backup/preview', '/api/backup/import')
        if not 0 < length <= (16 * 1024 * 1024 if backup else 1_300_000):
            return self.error(413, '记录为空或过长。')
        data = json.loads(self.rfile.read(length).decode('utf-8'))
        if not isinstance(data, dict):
            return self.error(400, '请检查记录格式。')
        if backup:
            if path == '/api/backup/preview':
                return self.reply(200, service.journal.preview_import(data))
            return self.reply(200, service.journal.import_missing(data))
        if path == '/api/lan' and self.command == 'POST':
            if not server.local:
                return self.error(403, '请从电脑端设置手机连接。')
            if type(data.get('enabled')) is not bool:
                return self.error(400, '请指定是否开启。')
            try:
                url = service.share(data['enabled'])
            except (OSError, subprocess.SubprocessError, ValueError):
                return self.error(503, '没有可用的局域网接口，请连接 Wi-Fi 或有线网络后重试。')
            return self.reply(200, dict(phoneUrl=url))
        match = ENTRY.fullmatch(path)
        if match and self.command in ('PUT', 'DELETE'):
            return self.reply(200, service.journal.save(match[1], data, self.command == 'DELETE'))
        if SPREAD_ITEM.fullmatch(path) and self.command in ('PUT', 'DELETE'):
            collection, item_id = path.split('/')[-2:]
            return self.reply(200, service.journal.save_spread_item(
                collection, item_id, data, self.command == 'DELETE'))
        self.error(404, '请求的页面不存在。')

    def request_api(self):
        try:
            self.dispatch()
        except Conflict as exc:
            self.reply(409, dict(current=exc.args[0], error='其他页面已更改这条记录。'))
        except (ValueError, RecursionError) as exc:
            msg = str(exc) if type(exc) is ValueError and not str(exc).isascii() else '请检查记录格式。'
            self.error(400, msg)
        except (ConnectionError, socket.timeout):
            pass
        except (sqlite3.Error, OSError):
            self.error(503, '电脑端暂时无法读写文件，请保留当前内容并稍后重试。')

    do_GET = do_HEAD = do_PUT = do_DELETE = do_POST = request_api


def already_running(port):
    with closing(HTTPConnection('127.0.0.1', port, timeout=2)) as conn:
        try:
            conn.request('GET', '/api/health')
            return json.loads(conn.getresponse().read(256)).get('service') == 'morning-wind-journal'
        except (OSError, ValueError, AttributeError, HTTPException):
            return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=PORT)
    parser.add_argument('--data-dir', type=Path, default=ROOT / '.journal')
    parser.add_argument('--lan', action='store_true', help='同时开启同一局域网内的手机连接')
    parser.add_argument('--open', action='store_true', help='启动后打开本机浏览器')
    args = parser.parse_args()
    os.umask(0o077)
    try:
        service = Service(args.port, args.data_dir)
    except OSError:
        if args.open and already_running(args.port):
            webbrowser.open(f'http://127.0.0.1:{args.port}/')
            return
        raise
    try:
        if args.lan:
            service.share(True)
        print('晨风塔罗已启动', service.desktop.url, flush=True)
        print('使用时请保持这个窗口打开。按 Control + C 可停止服务。', flush=True)
        if args.open:
            webbrowser.open(service.desktop.url)
        service.desktop.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        service.close()


if __name__ == '__main__':
    main()
