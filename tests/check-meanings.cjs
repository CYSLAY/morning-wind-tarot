// Run with node tests/check-meanings.cjs before publishing the static site.
const assert = require('node:assert/strict');
global.window = {};
require('../web/deck.js');
require('../web/meanings.js');
const { DECK, MEANINGS } = window;
const ids = DECK.map(card => card.id);
assert.equal(ids.length, 78);
assert.deepEqual(Object.keys(MEANINGS).sort(), ids.sort());

const seen = new Map();
function checkText(text, label) {
  assert.equal(typeof text, 'string', label);
  assert(text.trim() && !/^(待补|待写|暂无|TODO)/.test(text), label);
  assert(!seen.has(text), label + ' duplicates ' + seen.get(text));
  seen.set(text, label);
}

for (const id of ids) {
  assert.equal(MEANINGS[id].length, 2, id);
  for (const [index, m] of MEANINGS[id].entries()) {
    const name = id + (index ? ' 逆位' : ' 正位');
    assert.equal(m.tags.length, 3, name);
    assert.equal(new Set(m.tags).size, 3, name);
    assert(m.tags.every(tag => typeof tag === 'string' && tag.trim()), name);
    for (const key of ['hint', 'symbol', 'question']) checkText(m[key], name + ' ' + key);
    assert(m.question.endsWith('？'), name);
    assert.equal(m.examples.length, 2, name);
    m.examples.forEach((text, i) => checkText(text, name + ' example ' + (i + 1)));
  }
}
console.log('Verified all 78 cards, 156 readings and 312 examples.');
