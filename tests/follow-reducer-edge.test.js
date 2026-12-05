const test = require('node:test');
const assert = require('node:assert/strict');
const { initialFollowState, reduceFollow } = require('../src/presence/followReducer');

test('an update can replace the selection without losing the path', () => {
  let state = reduceFollow(initialFollowState(), {
    type: 'activate',
    path: 'a.js',
    selection: { anchor: 1, active: 1 }
  });
  state = reduceFollow(state, { type: 'update', selection: { anchor: 4, active: 4 } });
  assert.equal(state.path, 'a.js');
  assert.deepEqual(state.selection, { anchor: 4, active: 4 });
});

test('an update can replace the path without losing the selection', () => {
  let state = reduceFollow(initialFollowState(), {
    type: 'activate',
    path: 'a.js',
    selection: { anchor: 1, active: 1 }
  });
  state = reduceFollow(state, { type: 'update', path: 'b.js' });
  assert.equal(state.path, 'b.js');
  assert.deepEqual(state.selection, { anchor: 1, active: 1 });
});

test('release clears a previous missing reason', () => {
  let state = reduceFollow(initialFollowState(), {
    type: 'activate',
    path: 'a.js',
    selection: { anchor: 0, active: 0 }
  });
  state = reduceFollow(state, { type: 'target-missing' });
  assert.equal(state.reason, 'missing');
  state = reduceFollow(state, { type: 'release' });
  assert.equal(state.reason, null);
});
