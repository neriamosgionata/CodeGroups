const test = require('node:test');
const assert = require('node:assert/strict');
const { initialFollowState, reduceFollow } = require('../src/presence/followReducer');

test('follow activates, updates, and releases', () => {
  let state = initialFollowState();
  state = reduceFollow(state, { type: 'activate', path: 'a.js', selection: { anchor: 1, active: 1 } });
  assert.equal(state.active, true);
  assert.equal(state.path, 'a.js');

  state = reduceFollow(state, { type: 'update', path: 'b.js', selection: { anchor: 3, active: 3 } });
  assert.equal(state.path, 'b.js');

  state = reduceFollow(state, { type: 'release' });
  assert.equal(state.active, false);
  assert.equal(state.path, null);
});

test('updates are ignored while inactive', () => {
  const state = reduceFollow(initialFollowState(), { type: 'update', path: 'x.js' });
  assert.equal(state.active, false);
  assert.equal(state.path, null);
});

test('a missing target releases with a reason', () => {
  let state = reduceFollow(initialFollowState(), { type: 'activate', path: 'a.js', selection: { anchor: 0, active: 0 } });
  state = reduceFollow(state, { type: 'target-missing' });
  assert.equal(state.active, false);
  assert.equal(state.reason, 'missing');
});

test('activation without a path is ignored', () => {
  const state = reduceFollow(initialFollowState(), { type: 'activate', path: null, selection: { anchor: 0, active: 0 } });
  assert.equal(state.active, false);
});
