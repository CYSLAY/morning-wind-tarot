"""Run with python3 -B -m unittest discover -s tests. Uses disposable files only."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, ExitStack
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sqlite3
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

import server


TODAY = '2024-05-10'
DAY = '/api/entries/' + TODAY
NEW = dict(card='M07', reversed=False, events='', reflection='', rev=0)


def request(base, path='/api/state', method='GET', data=None, headers=None):
    url = urlsplit(base)
    headers = dict(headers or {})
    if data is not None:
        data = json.dumps(data)
        headers.setdefault('Content-Type', 'application/json')
    with closing(HTTPConnection(url.hostname, url.port, timeout=5)) as conn:
        conn.request(method, path, data, headers)
        res = conn.getresponse()
        body = res.read()
        if body and res.getheader('Content-Type').startswith('application/json'):
            body = json.loads(body)
        return res.status, body, dict(res.getheaders())


class JournalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        web = root / 'web'
        web.mkdir()
        (web / 'index.html').write_text('Hello')
        (web / 'moon.webp').write_bytes(b'test')
        self.service = server.Service(0, root / 'private', web)
        self.base = self.service.desktop.url
        self.thread = Thread(target=self.service.desktop.serve_forever, args=(.03,), daemon=True)
        self.thread.start()
        self.addCleanup(self.service.close)
        self.addCleanup(self.service.desktop.shutdown)
        (web / 'secret').symlink_to(self.service.journal.path)
        self.assertEqual(self.api()['entries'], {})
        self.api(DAY, 'PUT', NEW)

    def api(self, *args, expected=200, **kwargs):
        status, body, _ = request(self.base, *args, **kwargs)
        self.assertEqual(status, expected, body)
        return body

    def test_first_record(self):
        first = self.api()
        self.assertTrue(first['local'])
        self.assertIsNone(first['phoneUrl'])
        self.assertEqual(list(first['entries']), [TODAY])
        record = first['entries'][TODAY]
        self.assertEqual({key: record[key] for key in NEW}, dict(NEW, rev=1))
        self.assertEqual(self.api(DAY, 'PUT', record), record)
        self.assertTrue(server.already_running(self.service.desktop.server_port))

    def test_write_conflict_delete_and_restart(self):
        old = self.api()['entries'][TODAY]
        updated = self.api(DAY, 'PUT', dict(old, events='演示记录 🌤', reflection='测试修改'))
        self.assertEqual(updated['rev'], 2)
        self.assertEqual(self.api(DAY, 'PUT', old, expected=409)['current'], updated)
        self.assertEqual(self.api(DAY, 'DELETE', {'rev': 1}, expected=409)['current'], updated)
        self.assertEqual(server.Journal(self.service.directory).entries()[TODAY], updated)
        self.assertTrue(self.api(DAY, 'DELETE', {'rev': 2})['deleted'])
        self.assertIsNone(self.api(DAY, 'PUT', updated, expected=409)['current'])
        self.assertEqual(server.Journal(self.service.directory).entries(), {})
        again = self.api(DAY, 'PUT', dict(NEW, card='P14'))
        self.assertEqual(again['rev'], 4)
        self.api(DAY, 'PUT', old, expected=409)
        with closing(sqlite3.connect(self.service.journal.path)) as conn:
            rows = conn.execute('SELECT value FROM revisions ORDER BY rev').fetchall()
            self.assertEqual(len(rows), 4)
            self.assertEqual(json.loads(rows[1][0]), updated)
            self.assertIsNone(rows[2][0])

    def test_concurrent_changes(self):
        def save(num):
            return request(self.base, DAY, 'PUT', dict(NEW, rev=1, events=str(num)))[0]
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = sorted(pool.map(save, range(4)))
        self.assertEqual(results, [200, 409, 409, 409])

    def test_validation_and_isolation(self):
        self.assertEqual(self.api('/'), b'Hello')
        self.assertEqual(request(self.base, '/moon.webp')[2]['Content-Type'], 'image/webp')
        for path in ['/../private/journal.sqlite3', '/%2e%2e/private/journal.sqlite3',
                     '/.journal/journal.sqlite3', '/secret', '/server.py', '/api']:
            self.api(path, expected=404)
        for host in ['malicious.invalid', 'localhost:9']:
            self.api(headers={'Host': host}, expected=403)
        for headers in [{'Origin': 'https://other.invalid'}, {'Sec-Fetch-Site': 'cross-site'},
                        {'Content-Type': 'text/plain'}]:
            self.api(DAY, 'PUT', dict(NEW, rev=1), headers=headers, expected=403)
        self.api('/api/entries/2026-02-29', 'PUT', NEW, expected=400)
        for field in [{'rev': True}, {'rev': -1}, {'card': 'P00'}, {'card': 'S15'},
                      {'card': 'M22'}, {'card': 'A08'}, {'reversed': 0},
                      {'events': None}, {'reflection': 'a' * 50001}]:
            self.api(DAY, 'PUT', dict(NEW, **field), expected=400)
        self.assertEqual(self.api('/api/entries/2028-02-29', 'PUT', NEW)['rev'], 1)

    def test_local_subnet(self):
        subnet = server.limited_subnet('10.2.3.4', '255.0.0.0')
        self.assertEqual(str(subnet), '10.2.3.0/24')
        self.assertEqual(str(server.limited_subnet('192.168.1.225', 27)), '192.168.1.224/27')
        with patch.object(server, 'lan_interface', side_effect=OSError('offline')):
            result = self.api('/api/lan', 'POST', dict(enabled=True), expected=503)
            self.assertIn('局域网', result['error'])
            self.assertIsNone(self.api()['phoneUrl'])

    def test_pair_and_revoke(self):
        with ExitStack() as stack:
            if not os.environ.get('TEST_MORNING_PRIVATE_NETWORK'):
                interface = ('127.0.0.1', server.limited_subnet('127.0.0.1', 32))
                stack.enter_context(patch.object(server, 'lan_interface', return_value=interface))
            phone = self.api('/api/lan', 'POST', dict(enabled=True))['phoneUrl']
            self.assertEqual(phone, self.api()['phoneUrl'])
            self.assertEqual(request(phone)[0], 401)
            self.assertEqual(request(phone, '/?key=invalid')[0], 401)
            path = '/?' + urlsplit(phone).query
            status, _, info = request(phone, path)
            self.assertEqual(status, 303)
            self.assertEqual(info['Location'], '/')
            self.assertIn('HttpOnly', info['Set-Cookie'])
            auth = {'Cookie': info['Set-Cookie'].split(';')[0]}
            status, remote, _ = request(phone, headers=auth)
            self.assertEqual(status, 200)
            self.assertFalse(remote['local'])
            self.assertIsNone(remote['phoneUrl'])
            self.assertEqual(request(phone, '/api/lan', 'POST', dict(enabled=False), auth)[0], 403)
            status, _, _ = request(phone, DAY, 'PUT', dict(NEW, rev=1, events='手机修改'), auth)
            self.assertEqual(status, 200)
            self.assertEqual(self.api()['entries'][TODAY]['events'], '手机修改')
            self.assertIsNone(self.api('/api/lan', 'POST', dict(enabled=False))['phoneUrl'])
            with self.assertRaises(OSError):
                request(phone, headers=auth)
            other = self.api('/api/lan', 'POST', dict(enabled=True))['phoneUrl']
            self.assertNotEqual(urlsplit(other).query, urlsplit(phone).query)
            self.assertEqual(request(other, path)[0], 401)
            self.assertEqual(request(other, headers=auth)[0], 401)
            self.api('/api/lan', 'POST', dict(enabled=False))


if __name__ == '__main__':
    unittest.main()
