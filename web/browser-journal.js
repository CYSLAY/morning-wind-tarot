// GitHub Pages has no local Python service. Keep its records in this browser.
// Do not switch storage if a paired phone loses contact with the desktop.
'use strict';
const browserJournal = (() => {
  if (!location.hostname.endsWith('.github.io')) return null;
  const name = 'morning-wind:' + new URL('.', location.href).pathname;
  const failure = () => new Error('浏览器未能读写日记，请检查网站存储权限和可用空间。');
  let connection;
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () =>
          request.result.createObjectStore('days', { keyPath: 'date' });
        request.onerror = () => reject(failure());
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); connection = null; };
          db.onclose = () => { connection = null; };
          resolve(db);
        };
      }).catch(() => { connection = null; throw failure(); });
    }
    return connection;
  }

  async function api(path, method, body) {
    const reading = method === 'GET' && path === 'state';
    if (!reading && (!['PUT','DELETE'].includes(method) || !/^entries\/\d{4}-\d{2}-\d{2}$/.test(path))) {
      throw new Error('网页版不支持这项操作。');
    }
    const db = await open();
    // Check the version and store the new value in one transaction across tabs.
    return new Promise((resolve, reject) => {
      const tx = db.transaction('days', reading ? 'readonly' : 'readwrite');
      const days = tx.objectStore('days');
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure());
      if (reading) {
        const all = days.getAll();
        all.onsuccess = () => {
          const entries = Object.fromEntries(all.result.filter(row => !row.deleted)
            .map(row => [row.date, row]));
          result = { entries, local: false, phoneUrl: null };
        };
        return;
      }
      const date = path.slice('entries/'.length);
      const get = days.get(date);
      get.onsuccess = () => {
        const previous = get.result;
        const current = previous && !previous.deleted ? previous : null;
        if (body.rev !== (current?.rev || 0) || (method === 'DELETE' && !current)) {
          reject(Object.assign(new Error('其他标签页已更新了这一天。'), { status: 409, current }));
          return;
        }
        const rev = (previous?.rev || 0) + 1;
        const updatedAt = new Date().toISOString();
        const { card, reversed, events, reflection } = body;
        result = method === 'DELETE'
          ? { date, rev, updatedAt, deleted: true }
          : { date, rev, updatedAt, card, reversed, events, reflection };
        days.put(result);
      };
    });
  }
  return { api, name };
})();
