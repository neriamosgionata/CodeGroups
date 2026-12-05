const test = require('node:test');
const assert = require('node:assert/strict');
const { COLORS, createRoster, uniqueName } = require('../src/session/roster');

test('duplicate names are suffixed without changing the first', () => {
  const used = new Set();
  assert.equal(uniqueName('Alex', used), 'Alex');
  assert.equal(uniqueName('Alex', used), 'Alex (2)');
  assert.equal(uniqueName('Alex', used), 'Alex (3)');
});

test('the roster keeps the host first and gives distinct colors', () => {
  const roster = createRoster('Host', [
    { id: 'g1', name: 'Alex', color: COLORS[1] },
    { id: 'g2', name: 'Alex', color: COLORS[2] }
  ]);
  assert.deepEqual(roster.map((entry) => entry.name), ['Host', 'Alex', 'Alex (2)']);
  assert.equal(roster[0].id, 'host');
  assert.notEqual(roster[0].color, roster[1].color);
  assert.notEqual(roster[1].color, roster[2].color);
});

test('a guest without a color gets one from the palette', () => {
  const roster = createRoster('Host', [{ id: 'g1', name: 'Sam' }]);
  assert.ok(COLORS.includes(roster[1].color));
});
