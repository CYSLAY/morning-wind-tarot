// GitHub Pages has no local Python service. Keep its records in this browser.
// Do not switch storage if a paired phone loses contact with the desktop.
'use strict';
const browserJournal = (() => {
  if (!location.hostname.endsWith('.github.io')) return null;
  const name = 'morning-wind:' + new URL('.', location.href).pathname;
  const stores = { entries: 'days', spreads: 'spreads', templates: 'templates' };
  const failure = () => new Error('浏览器未能读写日记，请检查网站存储权限和可用空间。');
  const waitMs = 4000;
  const timeout = () => Object.assign(new Error('读取本机日记超时，请重新打开。无需清除浏览器数据。'), { storageTimeout: true });
  let connection, current;
  function release(db) {
    if (current === db) { current = null; connection = null; }
    db.close();
  }
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        let request, abandoned = false;
        try { request = indexedDB.open(name, 3); } catch { reject(failure()); return; }
        const fail = error => {
          abandoned = true;
          clearTimeout(timer);
          reject(error);
        };
        const timer = setTimeout(() => fail(timeout()), waitMs);
        request.onupgradeneeded = event => {
          if (abandoned) { request.transaction.abort(); return; }
          const db = request.result;
          if (event.oldVersion < 1) db.createObjectStore('days', { keyPath: 'date' });
          if (event.oldVersion < 2) {
            db.createObjectStore('spreads', { keyPath: 'id' });
            db.createObjectStore('templates', { keyPath: 'id' });
          }
          if (event.oldVersion < 3) db.createObjectStore('sync');
        };
        request.onblocked = () => fail(new Error('请先关闭其他已打开的晨风塔罗页面，再重新打开日记。'));
        request.onerror = () => fail(failure());
        request.onsuccess = () => {
          clearTimeout(timer);
          const db = request.result;
          // An open request cannot be cancelled. Never adopt a late connection.
          if (abandoned) { db.close(); return; }
          current = db;
          db.onversionchange = db.onclose = () => release(db);
          resolve(db);
        };
      }).catch(error => { connection = null; throw error; });
    }
    return connection;
  }

  function check(ok, message) {
    if (!ok) throw Object.assign(new Error(message), { status: 400 });
  }

  function text(value, limit, required = false) {
    check(typeof value === 'string' && Array.from(value).length <= limit &&
      !/[\uD800-\uDFFF]/u.test(value) && (!required || value.trim()), '请检查牌阵中的文字和字数。');
    return value;
  }

  function layout(value) {
    check(Array.isArray(value?.positions) && value.positions.length >= 1 &&
      value.positions.length <= 15, '牌阵需要 1 至 15 个牌位。');
    const used = new Set();
    const positions = Array.from(value.positions, position => {
      const { label, x, y } = position || {};
      check([x, y].every(n => Number.isInteger(n) && n >= 0 && n <= 6) &&
        !used.has(y * 7 + x), '牌位不能重叠或超出范围。');
      used.add(y * 7 + x);
      return { label: text(label, 24, true), x, y };
    });
    return { name: text(value.name, 32, true), positions };
  }

  function spread(body) {
    const snapshot = layout(body.layout);
    const { time } = body;
    // Use UTC only to validate calendar components, independent of OS time zone and DST.
    check(typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time) &&
      !time.startsWith('0000') && Number.isFinite(Date.parse(time + ':00Z')) &&
      new Date(time + ':00Z').toISOString().slice(0, 16) === time, '请选择有效的牌阵时间。');
    check(Array.isArray(body.cards) && body.cards.length === snapshot.positions.length, '请检查牌位数量。');
    const used = new Set();
    const cards = Array.from(body.cards, item => {
      if (item === null) return null;
      const { card, reversed } = item || {};
      check(typeof card === 'string' && /^(?:M(?:[01]\d|2[01])|[WCSP](?:0[1-9]|1[0-4]))$/.test(card) &&
        typeof reversed === 'boolean' && !used.has(card), '请检查牌面和方向，同一张牌只能出现一次。');
      used.add(card);
      return { card, reversed };
    });
    return { question: text(body.question, 500), time, notes: text(body.notes, 10000), layout: snapshot, cards };
  }

  async function api(path, method = 'GET', body) {
    const reading = method === 'GET' && path === 'state';
    const daily = /^entries\/\d{4}-\d{2}-\d{2}$/.test(path);
    if (!reading && (!['PUT','DELETE'].includes(method) ||
        (!daily && !/^(spreads|templates)\/[0-9a-f]{32}$/.test(path)))) {
      throw Object.assign(new Error('网页版不支持这项操作。'), { status: 404 });
    }
    const [collection, id] = path.split('/');
    const expected = body?.rev;
    let fields;
    if (!reading && !daily) {
      check(Number.isInteger(expected) && expected >= 0 && (body.id === undefined || body.id === id),
        '记录的编号或版本无效，请重新载入。');
      if (method === 'PUT') fields = collection === 'templates' ? layout(body) : spread(body);
    }
    const db = await open();
    // Check the version and store the new value in one transaction across tabs.
    return new Promise((resolve, reject) => {
      const tx = reading ? db.transaction(Object.values(stores), 'readonly') :
        db.transaction(stores[collection], 'readwrite');
      let result, timer;
      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(result);
        if (!reading && result) window.dispatchEvent(new CustomEvent('mw-write',
          { detail: { key: path, rev: result.rev } }));
      };
      tx.onabort = () => { clearTimeout(timer); reject(failure()); };
      if (reading) {
        timer = setTimeout(() => {
          reject(timeout());
          try { tx.abort(); } catch {}
          release(db);
        }, waitMs);
        result = { local: false, phoneUrl: null };
        for (const [key, store] of Object.entries(stores)) {
          const all = tx.objectStore(store).getAll();
          all.onsuccess = () => {
            result[key] = Object.fromEntries(all.result.filter(row => !row.deleted)
              .map(row => [key === 'entries' ? row.date : row.id, row]));
          };
        }
        return;
      }
      const store = tx.objectStore(stores[collection]);
      const get = store.get(id);
      get.onsuccess = () => {
        const previous = get.result;
        const current = previous && !previous.deleted ? previous : null;
        if (expected !== (current?.rev || 0) || (method === 'DELETE' && !current)) {
          reject(Object.assign(new Error('其他标签页已更新了这条记录。'), { status: 409, current }));
          return;
        }
        if (current && fields && Object.keys(fields).every(key =>
            JSON.stringify(fields[key]) === JSON.stringify(current[key]))) {
          result = current;
          return;
        }
        const rev = (previous?.rev || 0) + 1;
        const updatedAt = new Date().toISOString();
        result = daily ? { date: id, rev, updatedAt } : { id, rev, updatedAt };
        if (method === 'DELETE') result.deleted = true;
        else if (daily) {
          const { card, reversed, events, reflection } = body;
          Object.assign(result, { card, reversed, events, reflection });
        } else Object.assign(result, fields);
        store.put(result);
      };
    });
  }
  return { api, name, open, stores, layout, spread };
})();
