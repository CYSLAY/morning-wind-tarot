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
INSIGHT = '/api/insights/M08-0'
NOTE = dict(rev=0, summary='个人理解', keywords='观察、耐心')
PREVIEW = '/api/backup/preview'
IMPORT = '/api/backup/import'
SNAPSHOT = '/api/backup/previous'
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
            self.assertEqual(journal.state(), dict(entries={TODAY: latest}, spreads={}, templates={}, insights={}))
            reading = journal.save_spread_item('spreads', ITEM_ID, READING)
            self.assertEqual(server.Journal(directory).state()['spreads'], {ITEM_ID: reading})
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('PRAGMA user_version').fetchone()[0], 2)
                self.assertEqual(conn.execute('SELECT * FROM revisions ORDER BY rev').fetchall(), rows)
            self.assertEqual(journal.save(TODAY, dict(latest, reflection='继续写'))['rev'], 4)

    def test_daily_and_insight_fields(self):
        first = self.api()['entries'][TODAY]
        empty = dict(morning='', verdict='', pinned=False)
        self.assertEqual(self.api(DAY, 'PUT', dict(first, **empty)), first)
        saved = self.api(DAY, 'PUT', dict(first, morning='先观察', verdict='match', pinned=True))
        self.assertEqual(saved['rev'], 2)
        self.assertEqual(self.api(DAY, 'PUT', saved), saved)
        self.assertEqual(self.api(DAY, 'PUT', first, expected=409)['current'], saved)
        for changes in [dict(morning='字' * 10001), dict(morning=None), dict(verdict='other'),
                        dict(verdict=False), dict(pinned=1)]:
            self.api(DAY, 'PUT', dict(saved, **changes), expected=400)
        cleared = self.api(DAY, 'PUT', dict(saved, **empty))
        self.assertEqual(cleared['rev'], 3)
        self.assertTrue(set(cleared).isdisjoint(empty))
        for item in ('M22-1', 'M08-2', 'S00-1', 'W15-0', 'C14', ITEM_ID):
            self.api('/api/insights/' + item, 'PUT', NOTE, expected=404)
        for changes in [dict(id='M08-1'), dict(keywords='字' * 201), dict(summary='字' * 10001),
                        dict(keywords=None), dict(summary=True)]:
            self.api(INSIGHT, 'PUT', dict(NOTE, **changes), expected=400)
        note = self.api(INSIGHT, 'PUT', NOTE)
        self.assertEqual(self.api(INSIGHT, 'PUT', note), note)
        self.assertEqual(self.api(INSIGHT, 'PUT', NOTE, expected=409)['current'], note)
        reverse = self.api('/api/insights/C14-1', 'PUT', NOTE)
        self.assertEqual(server.Journal(self.service.directory).state()['insights'],
                         {'M08-0': note, 'C14-1': reverse})
        self.assertTrue(self.api(INSIGHT, 'DELETE', note)['deleted'])
        self.assertEqual(self.api()['insights'], {'C14-1': reverse})

    def test_preview_and_import(self):
        self.assertIsNone(self.api(SNAPSHOT))
        self.assertFalse(self.api('/api/backup/available'))
        old = self.api()['entries'][TODAY]
        legacy = dict(name='晨风塔罗', entries=[dict(old, cardName='战车', position='正位')])
        self.assertEqual(self.api(PREVIEW, 'POST', legacy)[0]['status'], 'same')
        self.api(IMPORT, 'POST', legacy, expected=409)
        self.api(INSIGHT, 'PUT', NOTE)
        self.api(INSIGHT, 'DELETE', {'rev': 1})
        second = dict(old, date='2024-05-11', rev=812, pinned=True, verdict='miss', morning='早晨')
        data = dict(name='晨风塔罗', schemaVersion=2, entries=[second],
                    spreads=[dict(READING, id=ITEM_ID)], templates=[dict(LAYOUT, id=ITEM_ID)],
                    insights=[dict(NOTE, id='C14-1')])
        mixed = dict(data, entries=[dict(old, events='有差异'), second], insights=[dict(NOTE, id='M08-0')])
        before = self.api()
        preview = self.api(PREVIEW, 'POST', mixed)
        self.assertEqual([r['status'] for r in preview], ['different', 'add', 'add', 'add', 'deleted'])
        self.assertEqual(before, self.api())
        self.api(IMPORT, 'POST', dict(data, insights=mixed['insights']), expected=409)
        self.assertEqual(before, self.api())
        self.assertIsNone(self.api(SNAPSHOT))
        self.assertEqual(self.api(IMPORT, 'POST', data)['count'], 4)
        state = self.api()
        fresh = state['entries'][second['date']]
        self.assertEqual(state['entries'][TODAY], old)
        self.assertEqual(fresh['rev'], 1)
        self.assertEqual(fresh['morning'], '早晨')
        self.assertEqual(fresh['verdict'], 'miss')
        self.assertTrue(fresh['pinned'])
        self.assertEqual(state['insights']['C14-1']['summary'], NOTE['summary'])
        self.assertTrue(all(r['status'] == 'same' for r in self.api(PREVIEW, 'POST', data)))
        prior = self.api(SNAPSHOT)
        self.assertTrue(self.api('/api/backup/available'))
        self.assertEqual(prior['entries'], [old])
        self.assertEqual(prior['insights'], [])
        self.assertEqual(self.api(PREVIEW, 'POST', prior)[0]['status'], 'same')
        self.api(IMPORT, 'POST', data, expected=409)
        self.assertEqual(self.api(SNAPSHOT), prior)
        self.assertEqual(state, self.api())

    def test_import_validation_and_rollback(self):
        row = dict(NEW, date='2024-05-11')
        data = dict(name='晨风塔罗', entries=[row])
        for update in [dict(name='other'), dict(schemaVersion=3), dict(schemaVersion=True),
                       dict(entries=[row, row]), dict(entries=[dict(row, deleted=True)]),
                       dict(entries=[dict(row, date='2024-02-30')]), dict(insights=[dict(NOTE, id='C00-0')]),
                       dict(templates=False), dict(spreads=[dict(READING, id=ITEM_ID, cards=[])])]:
            for path in (PREVIEW, IMPORT):
                self.api(path, 'POST', dict(data, **update), expected=400)
        self.assertEqual(self.api(PREVIEW, 'POST', data)[0]['status'], 'add')
        # Simulate a second editor adding and then deleting that date after preview.
        path = '/api/entries/' + row['date']
        saved = self.api(path, 'PUT', row)
        self.api(path, 'DELETE', saved)
        self.api(IMPORT, 'POST', data, expected=409)
        self.assertEqual(self.api(PREVIEW, 'POST', data)[0]['status'], 'deleted')
        before = self.api()
        with patch.object(server.Journal, '_append_item', side_effect=sqlite3.OperationalError()):
            self.api(IMPORT, 'POST', dict(data, entries=[dict(row, date='2024-05-12')],
                                          insights=[dict(NOTE, id='M08-0')]), expected=503)
        self.assertEqual(self.api(), before)
        self.assertIsNone(self.api(SNAPSHOT))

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

    def test_querent_preserved_for_older_editors(self):
        old = self.api(SPREAD, 'PUT', READING)
        self.assertNotIn('querent', old)
        self.assertEqual(self.api(SPREAD, 'PUT', dict(old, querent=' \t　')), old)
        name = '𠮷' * 80
        saved = self.api(SPREAD, 'PUT', dict(old, querent='　' + name + ' '))
        self.assertEqual(saved['rev'], 2)
        self.assertEqual(saved['querent'], name)
        legacy = dict(READING, rev=2)
        self.assertEqual(self.api(SPREAD, 'PUT', legacy), saved)
        changed = self.api(SPREAD, 'PUT', dict(legacy, notes='旧客户端更新'))
        self.assertEqual(changed['querent'], name)
        self.assertEqual(self.api(SPREAD, 'PUT', dict(saved, querent=''), expected=409)['current'], changed)
        cleared = self.api(SPREAD, 'PUT', dict(changed, querent=''))
        self.assertNotIn('querent', cleared)
        self.assertEqual(cleared['rev'], 4)
        self.assertEqual(server.Journal(self.service.directory).state()['spreads'][ITEM_ID], cleared)

    def test_querent_backup_and_validation(self):
        data = dict(name='晨风塔罗', entries=[], spreads=[dict(READING, id=ITEM_ID)])
        old = self.api(PREVIEW, 'POST', data)[0]
        self.assertNotIn('querent', old['value'])
        for invalid in [None, False, [], '𠮷' * 81, '\n甲', '乙\r', '甲\x00乙', '\u2028甲', '乙\u2029']:
            self.api(SPREAD, 'PUT', dict(READING, querent=invalid), expected=400)
            self.api(IMPORT, 'POST', dict(data, spreads=[dict(READING, id=ITEM_ID, querent=invalid)]),
                     expected=400)
        named = dict(data, schemaVersion=2, spreads=[dict(READING, id=ITEM_ID, querent='  甲 乙　')])
        self.assertEqual(self.api(PREVIEW, 'POST', named)[0]['value']['querent'], '甲 乙')
        self.assertEqual(self.api(IMPORT, 'POST', named)['count'], 1)
        self.assertEqual(self.api()['spreads'][ITEM_ID]['querent'], '甲 乙')
        self.assertEqual(self.api(PREVIEW, 'POST', data)[0]['status'], 'different')
        self.assertEqual(self.api(PREVIEW, 'POST', named)[0]['status'], 'same')
        self.api(IMPORT, 'POST', dict(data, spreads=[dict(READING, id='f' * 32)]))
        self.assertNotIn('querent', self.api()['spreads']['f' * 32])
        self.assertEqual(self.api(SNAPSHOT)['spreads'][0]['querent'], '甲 乙')

    def test_spread_clarifiers(self):
        whole = dict(slot=None, card='W01', reversed=False)
        targeted = dict(slot=0, card='M18', reversed=True)
        extras = [whole, targeted]
        saved = self.api(SPREAD, 'PUT', dict(READING, clarifiers=extras, querent='小江'))
        self.assertEqual(saved['clarifiers'], extras)
        self.assertEqual(self.api(SPREAD, 'PUT', saved), saved)
        legacy = dict(READING, rev=saved['rev'], notes='补写解读')
        # Omitting extras must not delete them, attach them to a new main card
        # or reuse them in the original positions.
        for cards in [[None, CARD], [dict(CARD, card='W02'), None], [CARD, dict(CARD, card='W01')]]:
            self.api(SPREAD, 'PUT', dict(legacy, cards=cards), expected=400)
        self.assertEqual(self.api()['spreads'][ITEM_ID], saved)
        updated = self.api(SPREAD, 'PUT', dict(legacy, cards=[dict(CARD, reversed=True), None]))
        self.assertEqual(updated['clarifiers'], extras)
        self.assertEqual(updated['querent'], '小江')
        self.api(SPREAD, 'PUT', dict(saved, clarifiers=[]), expected=409)
        cleared = self.api(SPREAD, 'PUT', dict(updated, clarifiers=[]))
        self.assertNotIn('clarifiers', cleared)
        self.assertEqual(cleared['rev'], updated['rev'] + 1)
        self.assertEqual(self.api(SPREAD, 'PUT', dict(cleared, clarifiers=[])), cleared)

    def test_clarifier_backup_and_validation(self):
        extra = dict(slot=0, card='S04', reversed=True)
        data = dict(name='晨风塔罗', schemaVersion=2, entries=[])
        invalid = [None, {}, [None], [CARD], [dict(extra, slot=None, unknown=1)], [extra, extra],
                   [dict(extra, card='M00')], [dict(extra, card='S15')], [dict(extra, reversed=1)],
                   *[[dict(extra, slot=i)] for i in [-1, False, '0', 1, 2, 0.5]]]
        for extras in invalid:
            reading = dict(READING, id=ITEM_ID, clarifiers=extras)
            self.api(SPREAD, 'PUT', reading, expected=400)
            self.api(IMPORT, 'POST', dict(data, spreads=[reading]), expected=400)
        self.api(SPREAD, 'PUT', dict(READING, cards=[None, None], clarifiers=[dict(extra, slot=None)]), expected=400)
        remaining = [f'M{i:02}' for i in range(1, 22)] + [f'{s}{i:02}' for s in 'WCSP' for i in range(1, 15)]
        all_cards = [dict(extra, card=code) for code in remaining]
        self.api(SPREAD, 'PUT', dict(READING, clarifiers=all_cards), expected=400)
        self.assertEqual(self.api()['spreads'], {})
        bundle = dict(data, spreads=[dict(READING, id=ITEM_ID, clarifiers=all_cards[:-1])])
        self.assertEqual(self.api(PREVIEW, 'POST', bundle)[0]['value']['clarifiers'], all_cards[:-1])
        self.api(IMPORT, 'POST', bundle)
        self.assertEqual(self.api()['spreads'][ITEM_ID]['clarifiers'], all_cards[:-1])
        self.api(IMPORT, 'POST', dict(data, spreads=[dict(READING, id='f' * 32)]))
        self.assertEqual(self.api(SNAPSHOT)['spreads'][0]['clarifiers'], all_cards[:-1])

    def test_concealed_deal(self):
        first = dict(slot=0, **CARD)
        other = dict(card='C10', reversed=True)
        last = dict(slot=1, **other)
        both = dict(READING, cards=[None, None], concealed=[first, last])
        saved = self.api(SPREAD, 'PUT', both)
        self.assertEqual(saved['concealed'], [first, last])
        # An older editor can still change notes but cannot deal into a hidden slot.
        legacy = dict(READING, rev=saved['rev'], notes='修改过的问题')
        self.api(SPREAD, 'PUT', legacy, expected=400)
        updated = self.api(SPREAD, 'PUT', dict(legacy, cards=[None, None]))
        self.assertEqual(updated['concealed'], saved['concealed'])
        self.api(SPREAD, 'PUT', dict(saved, concealed=[]), expected=409)
        # Reveal the second card first; a clarifier may target only that card.
        extra = dict(slot=1, card='M05', reversed=False)
        one = dict(updated, cards=[None, other], concealed=[first], clarifiers=[extra])
        partial = self.api(SPREAD, 'PUT', one)
        for changes in [dict(clarifiers=[dict(extra, slot=0)]), dict(clarifiers=[dict(extra, card='M00')]),
                        dict(concealed=[dict(first, card='C10')]), dict(concealed=[dict(first, card='M05')])]:
            self.api(SPREAD, 'PUT', dict(partial, **changes), expected=400)
        self.assertEqual(self.api()['spreads'][ITEM_ID], partial)
        done = self.api(SPREAD, 'PUT', dict(partial, cards=[CARD, other], concealed=[]))
        self.assertNotIn('concealed', done)
        self.assertEqual(done['clarifiers'], [extra])
        self.assertEqual(self.api(SPREAD, 'PUT', dict(done, concealed=[])), done)

    def test_concealed_backup_and_validation(self):
        first, last = dict(slot=0, **CARD), dict(slot=1, card='P07', reversed=True)
        reading = dict(READING, cards=[None, None], id=ITEM_ID)
        data = dict(name='晨风塔罗', schemaVersion=2, entries=[])
        for hidden in [None, {}, [None], [CARD], [dict(first, extra=0)], [first, first],
                       [last, first], [first, dict(last, card='M00')], [dict(last, reversed=0)],
                       [dict(last, card='S15')], *[[dict(first, slot=i)] for i in [None, -1, True, '0', 2, 0.5]]]:
            item = dict(reading, concealed=hidden)
            self.api(SPREAD, 'PUT', item, expected=400)
            self.api(IMPORT, 'POST', dict(data, spreads=[item]), expected=400)
        self.assertFalse(self.api()['spreads'])
        dealt = dict(reading, concealed=[first, last])
        self.api(SPREAD, 'PUT', dict(dealt, clarifiers=[dict(slot=None, card='S02', reversed=False)]), expected=400)
        self.api(IMPORT, 'POST', dict(data, spreads=[dealt]))
        self.assertEqual(self.api()['spreads'][ITEM_ID]['concealed'], [first, last])
        self.api(IMPORT, 'POST', dict(data, spreads=[dict(READING, id='f' * 32)]))
        self.assertEqual(self.api(SNAPSHOT)['spreads'][0]['concealed'], [first, last])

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
            self.assertEqual(request(phone, SNAPSHOT, headers=auth)[0], 403)
            for target in (PREVIEW, IMPORT):
                self.assertEqual(request(phone, target, 'POST', {}, auth)[0], 403)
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
