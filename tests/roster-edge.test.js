const test = require('node:test');
const assert = require('node:assert/strict');
const { COLORS, createRoster, uniqueName } = require('../src/session/roster');

test('blank names fall back to guest', () => {
  const used = new Set();
  assert.equal(uniqueName('', used), 'guest');
  assert.equal(uniqueName('   ', used), 'guest (2)');
});

test('colors wrap after the palette is exhausted', () => {
  const guests = Array.from({ length: 10 }, (_, index) => ({ id: `g${index}`, name: `G${index}` }));
  const roster = createRoster('Host', guests);
  assert.equal(roster.length, 11);
  assert.equal(roster[1].color, COLORS[1]);
  assert.equal(roster[9].color, COLORS[0]);
});

test('a supplied guest color is preserved', () => {
  const roster = createRoster('Host', [{ id: 'g1', name: 'Sam', color: '#123456' }]);
  assert.equal(roster[1].color, '#123456');
});
