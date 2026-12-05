const test = require('node:test');
const assert = require('node:assert/strict');
const { applyOp, applySnapshot, createState, recordLocal } = require('../src/workspace/syncEngine');

test('inserts and deletes preserve CRLF sequences', () => {
  const state = createState('a\r\nb');
  applyOp(state, { opId: 'i', baseVersion: 0, start: 3, end: 3, text: 'X' });
  assert.equal(state.text, 'a\r\nXb');
  applyOp(state, { opId: 'd', baseVersion: 1, start: 1, end: 3, text: '' });
  assert.equal(state.text, 'aXb');
});

test('an empty document accepts an insert at zero', () => {
  const state = createState('');
  applyOp(state, { opId: 'i', baseVersion: 0, start: 0, end: 0, text: 'hello' });
  assert.equal(state.text, 'hello');
});

test('a local CRLF normalization emits a minimal delete', () => {
  const state = createState('a\r\nb');
  const ops = recordLocal(state, 'a\nb', 'crlf');
  assert.equal(state.text, 'a\nb');
  assert.equal(ops.length, 1);
  assert.equal(ops[0].text, '');
  assert.equal(ops[0].start, 1);
  assert.equal(ops[0].end, 2);
});

test('an op after a snapshot uses the snapshot version as its base', () => {
  const state = createState('old');
  applySnapshot(state, { text: 'new', version: 4 });
  applyOp(state, { opId: 'i', baseVersion: 4, start: 3, end: 3, text: '!' });
  assert.equal(state.text, 'new!');
  assert.equal(state.version, 5);
});

test('a stale op after a snapshot yields a fresh snapshot', () => {
  const state = createState('old');
  applySnapshot(state, { text: 'new', version: 4 });
  const result = applyOp(state, { opId: 'i', baseVersion: 0, start: 0, end: 0, text: '!' });
  assert.ok(result.snapshot);
  assert.equal(result.snapshot.version, 4);
});
