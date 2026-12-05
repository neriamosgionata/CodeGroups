const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { reconcileDocument } = require('../src/workspace/reconcile');

function makeEntry(initial) {
  let text = initial;
  return {
    entry: {
      uri: vscode.Uri.parse('file:///tmp/a.js'),
      document: {
        getText: () => text,
        positionAt: (offset) => ({ offset })
      }
    },
    get text() {
      return text;
    },
    set text(value) {
      text = value;
    }
  };
}

test.beforeEach(() => vscode._reset());

test('reconcile applies the minimal edit', async () => {
  const state = makeEntry('abc');
  const applied = [];
  vscode.workspace.applyEdit = async (edit) => {
    for (const op of edit.ops) {
      applied.push(op);
      state.text = op.text;
    }
    return true;
  };
  assert.equal(await reconcileDocument(state.entry, 'aXc'), true);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].range.start.offset, 1);
});

test('reconcile retries once when applyEdit reports a concurrent change', async () => {
  const state = makeEntry('abc');
  let calls = 0;
  vscode.workspace.applyEdit = async (edit) => {
    calls += 1;
    if (calls === 1) {
      state.text = 'abXc';
      return false;
    }
    state.text = 'aXc';
    return true;
  };
  assert.equal(await reconcileDocument(state.entry, 'aXc'), true);
  assert.equal(calls, 2);
});

test('reconcile returns false when it cannot reach the target', async () => {
  const state = makeEntry('abc');
  vscode.workspace.applyEdit = async () => false;
  assert.equal(await reconcileDocument(state.entry, 'zzz'), false);
  assert.equal(state.text, 'abc');
});
