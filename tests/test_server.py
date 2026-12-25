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
ITEM_ID = '0123456789abcdef' * 2
SPREAD = '/api/spreads/' + ITEM_ID
TEMPLATE = '/api/templates/' + ITEM_ID
SLOT = dict(label='过去', x=0, y=0)
LAYOUT = dict(name='时间线', positions=[SLOT, dict(label='现在', x=6, y=6)])
CARD = dict(card='M00', reversed=False)
READING = dict(rev=0, question='接下来要做什么？', time='2024-02-29T22:30', notes='',
               layout=LAYOUT, cards=[CARD, None])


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

    def test_version_one_upgrade(self):
        # Start with the original diary schema and preserve all historical rows, including deletes.
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            path = directory / 'journal.sqlite3'
            first = dict(NEW, date=TODAY, rev=1, updatedAt='2024-05-10T12:00:00.000+00:00')
            latest = dict(first, rev=3, events='原有记录')
            rows = [(TODAY, rev, json.dumps(value) if value else None, first['updatedAt'])
                    for rev, value in enumerate([first, None, latest], 1)]
            with closing(sqlite3.connect(path)) as conn, conn:
                conn.execute('''CREATE TABLE revisions(
                    date TEXT NOT NULL, rev INTEGER NOT NULL, value TEXT,
                    updated TEXT NOT NULL, PRIMARY KEY (date, rev))''')
                conn.executemany('INSERT INTO revisions VALUES (?,?,?,?)', rows)
                conn.execute('PRAGMA user_version=1')
            journal = server.Journal(directory)
            self.assertEqual(journal.state(), dict(entries={TODAY: latest}, spreads={}, templates={}))
            reading = journal.save_spread_item('spreads', ITEM_ID, READING)
            self.assertEqual(server.Journal(directory).state()['spreads'], {ITEM_ID: reading})
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], 2)
                self.assertEqual(conn.execute('SELECT * FROM revisions ORDER BY rev').fetchall(), rows)
            self.assertEqual(journal.save(TODAY, dict(latest, reflection='继续写'))['rev'], 4)

    def test_spreads_keep_snapshot_and_versions(self):
        original = self.api()
        self.assertEqual(original['spreads'], {})
        self.assertEqual(original['templates'], {})
        template = self.api(TEMPLATE, 'PUT', dict(LAYOUT, rev=0))
        reading = self.api(SPREAD, 'PUT', dict(READING, layout=template))
        for path, item in [(TEMPLATE, template), (SPREAD, reading)]:
            self.assertEqual(item['id'], ITEM_ID)
            self.assertEqual(item['rev'], 1)
            self.assertTrue(item['updatedAt'])
            self.assertEqual(self.api(path, 'PUT', item), item)
            self.assertEqual(self.api(path, 'DELETE', {'rev': 0}, expected=409)['current'], item)
        self.assertEqual(reading['layout'], LAYOUT)
        self.assertEqual(reading['cards'], [CARD, None])
        renamed = self.api(TEMPLATE, 'PUT', dict(template, name='已修改'))
        self.assertEqual(self.api(TEMPLATE, 'PUT', template, expected=409)['current'], renamed)
        self.assertTrue(self.api(TEMPLATE, 'DELETE', dict(rev=2))['deleted'])
        completed = self.api(SPREAD, 'PUT', dict(reading, cards=[CARD, dict(card='P14', reversed=True)]))
        state = self.api()
        self.assertEqual(state['templates'], {})
        self.assertEqual(state['spreads'], {ITEM_ID: completed})
        self.assertEqual(completed['layout'], LAYOUT)
        self.assertEqual(state['entries'], original['entries'])
        self.assertEqual(self.api(SPREAD, 'PUT', reading, expected=409)['current'], completed)
        self.assertEqual(self.api(SPREAD, 'DELETE', dict(rev=2))['rev'], 3)
        self.assertEqual(server.Journal(self.service.directory).state()['spreads'], {})
        self.assertIsNone(self.api(SPREAD, 'PUT', completed, expected=409)['current'])
        self.assertIsNone(self.api(SPREAD, 'DELETE', dict(rev=0), expected=409)['current'])
        self.assertEqual(self.api(SPREAD, 'PUT', READING)['rev'], 4)
        self.assertEqual(self.api(TEMPLATE, 'PUT', dict(LAYOUT, rev=0))['rev'], 4)

    def test_spread_validation(self):
        for key in ['a' * 31, '1' * 33, 'A' * 32, 'z' * 32, '../templates/' + ITEM_ID, ITEM_ID + '/']:
            self.api('/api/spreads/' + key, 'PUT', READING, expected=404)
        for update in [dict(id='e' * 32), dict(rev=True), dict(rev=-1), dict(rev=None),
                       dict(question=None), dict(question='字' * 501), dict(notes='字' * 10001),
                       dict(layout=None), dict(time='2026-02-29T09:10'), dict(time='2025-01-01T24:00'),
                       dict(time=TODAY), dict(time=TODAY + 'T12:34Z'), dict(cards=[]),
                       dict(cards=[CARD, dict(CARD, reversed=True)]), dict(cards=[None, False]),
                       dict(cards=[None, dict(CARD, card='M22')]), dict(cards=[None, dict(CARD, reversed=1)])]:
            self.api(SPREAD, 'PUT', dict(READING, **update), expected=400)
        slots = [dict(label='名' * 24, x=i % 7, y=i // 7) for i in range(16)]
        for update in [dict(name='名' * 33), dict(name=' '), dict(positions=[]), dict(positions=slots),
                       dict(positions=[SLOT, SLOT]), dict(positions=[None]), dict(positions='牌位')]:
            self.api(TEMPLATE, 'PUT', dict(LAYOUT, rev=0, **update), expected=400)
        for update in [dict(x=-1), dict(x=True), dict(y=7), dict(y=1.5), dict(label='字' * 25), dict(label='')]:
            layout = dict(LAYOUT, positions=[dict(SLOT, **update)])
            self.api(TEMPLATE, 'PUT', dict(layout, rev=0), expected=400)
            self.api(SPREAD, 'PUT', dict(READING, layout=layout, cards=[None]), expected=400)
        largest = dict(READING, notes='🌤' * 10000, question='问' * 500, cards=[None] * 15,
                       layout=dict(name='阵' * 32, positions=slots[:15]))
        self.assertEqual(self.api(SPREAD, 'PUT', largest)['notes'], largest['notes'])
        self.assertEqual(self.api()['templates'], {})

    def test_concurrent_spread_changes(self):
        def write(n):
            return request(self.base, SPREAD, 'PUT', dict(READING, notes=str(n)))[0]
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sorted(pool.map(write, range(4))), [200, 409, 409, 409])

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
            self.assertEqual(request(phone, SPREAD, 'PUT', READING)[0], 401)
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
            status, saved, _ = request(phone, SPREAD, 'PUT', READING, auth)
            self.assertEqual(status, 200)
            self.assertEqual(self.api()['spreads'][ITEM_ID], saved)
            updated = self.api(SPREAD, 'PUT', dict(saved, notes='电脑修改'))
            status, conflict, _ = request(phone, SPREAD, 'DELETE', dict(rev=1), auth)
            self.assertEqual(status, 409)
            self.assertEqual(conflict['current'], updated)
            self.assertEqual(request(phone, headers=auth)[1]['spreads'][ITEM_ID], updated)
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
