const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyContentChanges,
  applyOp,
  applySnapshot,
  createState,
  diff,
  recordLocal,
  snapshot
} = require('../src/workspace/syncEngine');

function insert(state, opId, baseVersion, start, text) {
  return applyOp(state, { opId, baseVersion, start, end: start, text });
}

function remove(state, opId, baseVersion, start, end) {
  return applyOp(state, { opId, baseVersion, start, end, text: '' });
}

test('a remote insert applies and advances the version', () => {
  const state = createState('abc');
  const result = insert(state, 'a', 0, 1, 'X');
  assert.equal(state.text, 'aXbc');
  assert.equal(state.version, 1);
  assert.equal(result.version, 1);
});

test('same-offset inserts both survive in host arrival order', () => {
  const state = createState('');
  insert(state, 'a', 0, 0, 'A');
  insert(state, 'b', 0, 0, 'B');
  assert.equal(state.text, 'AB');
});

test('an insert after a deleted range shifts left', () => {
  const state = createState('abcdef');
  remove(state, 'd', 0, 2, 4);
  insert(state, 'i', 0, 4, 'X');
  assert.equal(state.text, 'abXef');
});

test('an insert inside a deleted range lands at its start', () => {
  const state = createState('abcdef');
  remove(state, 'd', 0, 2, 5);
  insert(state, 'i', 0, 3, 'X');
  assert.equal(state.text, 'abXf');
});

test('a delete expands over an inserted range', () => {
  const state = createState('abc');
  insert(state, 'i', 0, 1, 'XY');
  remove(state, 'd', 0, 0, 3);
  assert.equal(state.text, '');
});

test('delete-over-delete branches resolve deterministically', () => {
  const disjoint = createState('abcdefghij');
  remove(disjoint, 'd1', 0, 1, 2);
  remove(disjoint, 'd2', 0, 5, 7);
  assert.equal(disjoint.text, 'acdehij');

  const inside = createState('abcdefgh');
  remove(inside, 'd1', 0, 2, 6);
  remove(inside, 'd2', 0, 3, 4);
  assert.equal(inside.text, 'abgh');

  const containing = createState('abcdefgh');
  remove(containing, 'd1', 0, 3, 4);
  remove(containing, 'd2', 0, 2, 6);
  assert.equal(containing.text, 'abgh');

  const rightOverlap = createState('abcdefghij');
  remove(rightOverlap, 'd1', 0, 5, 9);
  remove(rightOverlap, 'd2', 0, 7, 10);
  assert.equal(rightOverlap.text, 'abcde');

  const leftOverlap = createState('abcdefghij');
  remove(leftOverlap, 'd1', 0, 5, 9);
  remove(leftOverlap, 'd2', 0, 4, 8);
  assert.equal(leftOverlap.text, 'abcdj');
});

test('a base version below the history floor yields a snapshot', () => {
  const state = createState('');
  for (let index = 0; index < 400; index += 1) {
    insert(state, `i${index}`, state.version, state.text.length, 'x');
  }
  const stale = insert(state, 'stale', 0, 0, 'Y');
  assert.ok(stale.snapshot);
  assert.equal(stale.snapshot.version, state.version);
  assert.equal(stale.snapshot.text, state.text);
});

test('a duplicate op is acknowledged only once', () => {
  const state = createState('abc');
  insert(state, 'same', 0, 0, 'X');
  const before = state.text;
  const again = insert(state, 'same', 0, 0, 'X');
  assert.equal(again.duplicate, true);
  assert.equal(state.text, before);
  assert.equal(state.version, 1);
});

test('invalid operations are rejected', () => {
  const state = createState('abc');
  assert.throws(() => insert(state, 'a', 9, 0, 'X'));
  assert.throws(() => remove(state, 'b', 0, 4, 6));
  assert.throws(() => applyOp(state, { opId: 'c', baseVersion: 0, start: 0, end: 2, text: 'XY' }));
  assert.throws(() => applyOp(state, { opId: 'd', baseVersion: 0, start: 2, end: 1, text: '' }));
  assert.throws(() => applyOp(state, { opId: 'e', baseVersion: 0, start: 0, end: 0, text: '' }));
});

test('utf-16 offsets stay aligned across surrogate pairs', () => {
  const state = createState('a😀b');
  insert(state, 'i', 0, 1, 'X');
  assert.equal(state.text, 'aX😀b');
  remove(state, 'd', 1, 2, 4);
  assert.equal(state.text, 'aXb');
});

test('local edits split replacements into a delete and an insert', () => {
  const state = createState('');
  const first = recordLocal(state, 'hello', 'local-1');
  assert.equal(first.length, 1);
  assert.equal(first[0].text, 'hello');
  assert.equal(state.text, 'hello');

  const second = recordLocal(state, 'heLLo', 'local-2');
  assert.equal(second.length, 2);
  assert.equal(second[0].text, '');
  assert.equal(second[0].start, 2);
  assert.equal(second[0].end, 4);
  assert.equal(second[1].text, 'LL');
  assert.equal(state.text, 'heLLo');

  const remote = createState('');
  insert(remote, 'r1', 0, 0, 'helo');
  remove(remote, 'r2', 1, 2, 3);
  insert(remote, 'r3', 2, 2, 'LL');
  assert.equal(remote.text, 'heLLo');
});

test('snapshot replaces state and clears history', () => {
  const state = createState('old');
  applySnapshot(state, snapshot({ text: 'new', version: 9 }));
  assert.equal(state.text, 'new');
  assert.equal(state.version, 9);
  assert.equal(state.history.length, 0);
});

test('a large local insert is split into ordered ops that reassemble', () => {
  const state = createState('');
  const text = 'x'.repeat(150 * 1024);
  const ops = recordLocal(state, text, 'big');
  assert.ok(ops.length > 1);
  const remote = createState('');
  for (const op of ops) {
    insert(remote, op.opId, op.baseVersion, op.start, op.text);
  }
  assert.equal(remote.text, text);
});

test('a large local delete is split into ordered ops that reassemble', () => {
  const text = 'y'.repeat(150 * 1024);
  const state = createState(text);
  const ops = recordLocal(state, '', 'big-delete');
  assert.ok(ops.length > 1);
  const remote = createState(text);
  for (const op of ops) {
    remove(remote, op.opId, op.baseVersion, op.start, op.end);
  }
  assert.equal(remote.text, '');
});

test('content changes apply against the base text in reverse offset order', () => {
  const text = applyContentChanges('abc', [
    { rangeOffset: 2, rangeLength: 0, text: 'Y' },
    { rangeOffset: 0, rangeLength: 1, text: 'X' }
  ]);
  assert.equal(text, 'XbYc');
});

test('diff reports the minimal changed range', () => {
  assert.deepEqual(diff('hello', 'heLLo'), { start: 2, end: 4, text: 'LL' });
  assert.deepEqual(diff('abc', 'abcX'), { start: 3, end: 3, text: 'X' });
  assert.deepEqual(diff('abcX', 'abc'), { start: 3, end: 4, text: '' });
  assert.equal(diff('same', 'same'), null);
});
