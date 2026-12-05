const test = require('node:test');
const assert = require('node:assert/strict');
const { applyOp, applySnapshot, createState, diff, recordLocal, snapshot } = require('../src/workspace/syncEngine');

test('a fully contained delete becomes a noop', () => {
  const state = createState('abcdef');
  applyOp(state, { opId: 'outer', baseVersion: 0, start: 1, end: 5, text: '' });
  const result = applyOp(state, { opId: 'inner', baseVersion: 0, start: 2, end: 3, text: '' });
  assert.equal(result.noop, true);
  assert.equal(state.text, 'af');
  assert.equal(state.version, 1);
});

test('inserts at a delete boundary stay deterministic', () => {
  const state = createState('abcdef');
  applyOp(state, { opId: 'd', baseVersion: 0, start: 2, end: 4, text: '' });
  applyOp(state, { opId: 'i', baseVersion: 0, start: 2, end: 2, text: 'X' });
  assert.equal(state.text, 'abXef');
});

test('recordLocal returns null for an unchanged buffer', () => {
  const state = createState('abc');
  assert.equal(recordLocal(state, 'abc', 'noop'), null);
  assert.equal(state.version, 0);
});

test('recordLocal emits one op for a pure insert or delete', () => {
  const insertState = createState('abc');
  assert.equal(recordLocal(insertState, 'abcX', 'i').length, 1);
  const deleteState = createState('abc');
  assert.equal(recordLocal(deleteState, 'ac', 'd').length, 1);
});

test('applySnapshot clears applied history and sets the floor', () => {
  const state = createState('abc');
  applyOp(state, { opId: 'x', baseVersion: 0, start: 0, end: 0, text: 'Y' });
  applySnapshot(state, { text: 'fresh', version: 12 });
  assert.equal(state.text, 'fresh');
  assert.equal(state.version, 12);
  assert.equal(state.floor, 12);
  assert.equal(state.history.length, 0);
  assert.deepEqual(snapshot(state), { text: 'fresh', version: 12 });
});

test('a stale base below the retained floor yields a snapshot, not a wrong transform', () => {
  const state = createState('');
  for (let index = 0; index < 300; index += 1) {
    applyOp(state, { opId: `i${index}`, baseVersion: state.version, start: state.text.length, end: state.text.length, text: 'x' });
  }
  const result = applyOp(state, { opId: 'stale', baseVersion: 0, start: 0, end: 0, text: 'Y' });
  assert.ok(result.snapshot);
});

test('diff keeps a shared suffix intact', () => {
  assert.deepEqual(diff('prefix-middle-suffix', 'prefix-changed-suffix'), {
    start: 7,
    end: 13,
    text: 'changed'
  });
});
