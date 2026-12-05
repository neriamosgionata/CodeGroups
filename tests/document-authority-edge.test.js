const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { DocumentAuthority } = require('../src/workspace/documentAuthority');

async function setup() {
  vscode._reset();
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-authority-edge-'));
  const root = path.join(base, 'root');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'a.txt'), 'abc', 'utf8');
  await fs.writeFile(path.join(root, 'b.txt'), 'bee', 'utf8');
  await fs.writeFile(path.join(root, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
  const rootUri = vscode.Uri.file(root);
  vscode.workspace.workspaceFolders = [{ uri: rootUri }];
  const ops = [];
  const authority = new DocumentAuthority({ rootUri, onOp: (entry) => ops.push(entry) });
  return { base, root, rootUri, authority, ops };
}

test.beforeEach(() => vscode._reset());

test('a binary file is served as bytes and never enters text sync', async () => {
  const { base, authority } = await setup();
  try {
    const read = await authority.read('bin.dat');
    assert.deepEqual(read.bytes, Buffer.from([0, 1, 2, 3]));
    assert.equal(read.version, 0);
    assert.equal(authority.entries.has('bin.dat'), false);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a host local delete emits one delete op', async () => {
  const { base, rootUri, authority, ops } = await setup();
  try {
    const uri = vscode.Uri.joinPath(rootUri, 'a.txt');
    await authority.read('a.txt');
    const document = vscode._docs.get(uri.toString());
    document.setText('ac');
    vscode._change(uri, [{ rangeOffset: 1, rangeLength: 1, text: '' }]);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].op.text, '');
    assert.equal(ops[0].op.start, 1);
    assert.equal(ops[0].op.end, 2);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a host local replacement emits a delete then an insert', async () => {
  const { base, rootUri, authority, ops } = await setup();
  try {
    const uri = vscode.Uri.joinPath(rootUri, 'a.txt');
    await authority.read('a.txt');
    const document = vscode._docs.get(uri.toString());
    document.setText('aXc');
    vscode._change(uri, [{ rangeOffset: 1, rangeLength: 1, text: 'X' }]);
    assert.equal(ops.length, 2);
    assert.equal(ops[0].op.text, '');
    assert.equal(ops[1].op.text, 'X');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a guest can save and snapshot a file the host had not opened', async () => {
  const { base, root, authority } = await setup();
  try {
    const applied = await authority.apply('b.txt', { opId: 'g1', baseVersion: 0, start: 3, end: 3, text: '!' });
    assert.equal(applied.ack, 1);
    await authority.save('b.txt');
    assert.equal(await fs.readFile(path.join(root, 'b.txt'), 'utf8'), 'bee!');
    const snapshot = await authority.snapshot('b.txt');
    assert.equal(snapshot.text, 'bee!');
    assert.equal(snapshot.version, 1);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('an empty file reads as empty text at version zero', async () => {
  const { base, root, authority } = await setup();
  try {
    await fs.writeFile(path.join(root, 'empty.txt'), '', 'utf8');
    const read = await authority.read('empty.txt');
    assert.equal(read.bytes.length, 0);
    assert.equal(read.version, 0);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
