const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { RemoteDocuments } = require('../src/workspace/remoteDocuments');

function makeDocument() {
  let text = 'abc';
  const document = {
    uri: vscode.Uri.parse('codegroups://room/a.js'),
    getText: () => text,
    _getText: () => text,
    positionAt: (offset) => ({ offset }),
    offsetAt: (position) => position.offset,
    setText(next) {
      text = next;
      return this;
    },
    _set(next) {
      text = next;
    }
  };
  vscode._docs.set(document.uri.toString(), document);
  return document;
}

test.beforeEach(() => vscode._reset());

test('attach seeds the host version so the first op has a valid base', () => {
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  const document = makeDocument();
  documents.attach(document, 7);
  document._set('abcX');
  vscode._emitChange(document, [{ rangeOffset: 3, rangeLength: 0, text: 'X' }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op.baseVersion, 7);
  documents.dispose();
});

test('a remote op with the wrong base requests a resync', async () => {
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  documents.attach(makeDocument(), 3);
  await documents.onRemoteOp('a.js', { opId: 'x', baseVersion: 1, start: 0, end: 0, text: 'Y' });
  assert.deepEqual(sent[0], { k: 'resync', path: 'a.js' });
  documents.dispose();
});

test('back-to-back remote ops are checked in serialized order', async () => {
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  const document = makeDocument();
  documents.attach(document, 0);
  const first = documents.onRemoteOp('a.js', { opId: 'one', baseVersion: 0, start: 0, end: 0, text: 'X' });
  const second = documents.onRemoteOp('a.js', { opId: 'two', baseVersion: 1, start: 3, end: 3, text: 'Y' });
  await Promise.all([first, second]);
  assert.equal(document.getText(), 'XabYc');
  assert.equal(sent.length, 0);
  documents.dispose();
});

test('offline local changes are not sent', () => {
  const sent = [];
  const documents = new RemoteDocuments({ send: (message) => sent.push(message) });
  const document = makeDocument();
  documents.attach(document, 0);
  documents.setOnline(false);
  document._set('abcX');
  vscode._emitChange(document, [{ rangeOffset: 3, rangeLength: 0, text: 'X' }]);
  assert.equal(sent.length, 0);
  documents.dispose();
});

test('closing a remote document drops its entry', () => {
  const documents = new RemoteDocuments({ send: () => {} });
  const document = makeDocument();
  documents.attach(document, 0);
  assert.equal(documents.entries.size, 1);
  vscode._close(document);
  assert.equal(documents.entries.size, 0);
  documents.dispose();
});
