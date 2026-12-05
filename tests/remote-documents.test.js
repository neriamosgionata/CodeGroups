const test = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('bun:test');

let text = 'abc';
let changeHandler = null;

class Range {
  constructor(start, end) {
    this.start = start;
    this.end = end;
  }
}

class WorkspaceEdit {
  constructor() {
    this.ops = [];
  }

  replace(uri, range, value) {
    this.ops.push({ range, value });
  }
}

mock.module('vscode', () => ({
  Range,
  WorkspaceEdit,
  workspace: {
    onDidChangeTextDocument(handler) {
      changeHandler = handler;
      return { dispose() {} };
    },
    onDidCloseTextDocument() {
      return { dispose() {} };
    },
    async applyEdit(edit) {
      for (const op of edit.ops) {
        text = text.slice(0, op.range.start.offset) + op.value + text.slice(op.range.end.offset);
      }
      return true;
    }
  }
}));

const { RemoteDocuments } = require('../src/workspace/remoteDocuments');

function makeDocument() {
  return {
    uri: {
      scheme: 'codegroups',
      authority: 'room',
      path: '/a.js',
      toString() {
        return 'codegroups://room/a.js';
      }
    },
    getText() {
      return text;
    },
    positionAt(offset) {
      return { offset };
    }
  };
}

test('a guest local change emits an op once', () => {
  text = 'abc';
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  const document = makeDocument();
  documents.attach(document);

  text = 'aXc';
  changeHandler({ document, contentChanges: [{ rangeOffset: 1, rangeLength: 1, text: 'X' }] });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].k, 'op');
  assert.equal(sent[0].op.text, '');
  assert.equal(sent[1].op.text, 'X');

  changeHandler({ document, contentChanges: [] });
  assert.equal(sent.length, 2);
  documents.dispose();
});

test('a remote op reconciles the editor without emitting a new op', async () => {
  text = 'abc';
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  const document = makeDocument();
  documents.attach(document);

  text = 'aXc';
  changeHandler({ document, contentChanges: [{ rangeOffset: 1, rangeLength: 1, text: 'X' }] });
  assert.equal(sent.length, 2);

  await documents.onRemoteOp('a.js', { opId: 'remote', baseVersion: 2, start: 0, end: 0, text: 'Y' });
  assert.equal(text, 'YaXc');
  assert.equal(sent.length, 2);
  documents.dispose();
});

test('a snapshot replaces the guest text', async () => {
  text = 'old';
  const documents = new RemoteDocuments({ send: () => {} });
  const document = makeDocument();
  documents.attach(document);
  await documents.onSnapshot('a.js', 'fresh', 9);
  assert.equal(text, 'fresh');
  documents.dispose();
});
