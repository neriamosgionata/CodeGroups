const test = require('node:test');
const assert = require('node:assert/strict');
const { ActivityTracker, buildParticipants } = require('../src/session/activity');

test('participants show who is viewing or editing which file', () => {
  const now = 1000;
  const editing = new Map([['g1', { path: 'src/a.js', until: now + 500 }]]);
  const presencePaths = new Map([['host', 'README.md'], ['g1', 'old.js']]);
  const participants = buildParticipants({
    roster: [
      { id: 'host', name: 'Host', color: '#e06c75' },
      { id: 'g1', name: 'Alex', color: '#61afef' },
      { id: 'g2', name: 'Sam', color: '#98c379' }
    ],
    presencePaths,
    editing,
    selfId: 'host',
    now
  });
  assert.deepEqual(participants, [
    { id: 'host', name: 'Host', color: '#e06c75', self: true, path: 'README.md', editing: false },
    { id: 'g1', name: 'Alex', color: '#61afef', self: false, path: 'src/a.js', editing: true },
    { id: 'g2', name: 'Sam', color: '#98c379', self: false, path: null, editing: false }
  ]);
});

test('an expired editing mark falls back to the current viewed file', async () => {
  let changes = 0;
  const tracker = new ActivityTracker({ ttlMs: 10, onChange: () => { changes += 1; } });
  tracker.mark('g1', 'a.js');
  tracker.mark('g1', 'a.js');
  assert.equal(tracker.editing.get('g1').path, 'a.js');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(tracker.editing.has('g1'), false);
  assert.ok(changes >= 1);
  tracker.clear();
});
