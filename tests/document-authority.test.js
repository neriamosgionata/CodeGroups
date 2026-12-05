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
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-authority-'));
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside.txt');
  await fs.mkdir(path.join(root, '.git'), { recursive: true });
  await fs.writeFile(path.join(root, 'a.txt'), 'abc', 'utf8');
  await fs.writeFile(path.join(root, '.git', 'config'), '[core]', 'utf8');
  await fs.writeFile(outside, 'secret', 'utf8');
  await fs.symlink(outside, path.join(root, 'link.txt'));
  const rootUri = vscode.Uri.file(root);
  vscode.workspace.workspaceFolders = [{ uri: rootUri }];
  const ops = [];
  const authority = new DocumentAuthority({ rootUri, onOp: (entry) => ops.push(entry) });
  return { base, root, rootUri, authority, ops };
}

test.afterEach(async () => {
  vscode._reset();
});

test('reading a host file opens a document at version zero', async () => {
  const { base, authority } = await setup();
  try {
    const read = await authority.read('a.txt');
    assert.equal(read.bytes.toString(), 'abc');
    assert.equal(read.version, 0);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a remote op applies to the document and emits no host op', async () => {
  const { base, rootUri, authority, ops } = await setup();
  try {
    const result = await authority.apply('a.txt', { opId: 'g1', baseVersion: 0, start: 1, end: 1, text: 'X' });
    assert.equal(result.ack, 1);
    assert.equal(result.op.text, 'X');
    const document = vscode._docs.get(vscode.Uri.joinPath(rootUri, 'a.txt').toString());
    assert.equal(document.getText(), 'aXbc');
    assert.equal(ops.length, 0);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a host local edit emits an op with the previous base version', async () => {
  const { base, rootUri, authority, ops } = await setup();
  try {
    const uri = vscode.Uri.joinPath(rootUri, 'a.txt');
    await authority.read('a.txt');
    const document = vscode._docs.get(uri.toString());
    document.setText('aXbcZ');
    vscode._change(uri, [{ rangeOffset: 4, rangeLength: 0, text: 'Z' }]);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].path, 'a.txt');
    assert.equal(ops[0].op.text, 'Z');
    assert.equal(ops[0].op.baseVersion, 0);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a duplicate guest op is acknowledged but not applied twice', async () => {
  const { base, rootUri, authority } = await setup();
  try {
    const op = { opId: 'same', baseVersion: 0, start: 0, end: 0, text: 'Y' };
    await authority.apply('a.txt', op);
    const again = await authority.apply('a.txt', op);
    assert.equal(again.ack, 1);
    const document = vscode._docs.get(vscode.Uri.joinPath(rootUri, 'a.txt').toString());
    assert.equal(document.getText(), 'Yabc');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('guest writes to execution-bearing metadata are refused', async () => {
  const { base, authority } = await setup();
  try {
    const result = await authority.apply('.git/config', { opId: 'g', baseVersion: 0, start: 0, end: 0, text: 'X' });
    assert.equal(result.error, 'not-writable');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('snapshot and read paths cannot escape the workspace root', async () => {
  const { base, authority } = await setup();
  try {
    await assert.rejects(authority.snapshot('../outside.txt'));
    await assert.rejects(authority.read('/etc/passwd'));
    await assert.rejects(authority.read('link.txt'));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a host save writes the live buffer including guest edits', async () => {
  const { base, root, authority } = await setup();
  try {
    await authority.apply('a.txt', { opId: 'g1', baseVersion: 0, start: 3, end: 3, text: '!' });
    await authority.save('a.txt');
    assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'abc!');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('snapshot returns the live text and version', async () => {
  const { base, authority } = await setup();
  try {
    await authority.apply('a.txt', { opId: 'g1', baseVersion: 0, start: 0, end: 0, text: 'Z' });
    const snapshot = await authority.snapshot('a.txt');
    assert.equal(snapshot.text, 'Zabc');
    assert.equal(snapshot.version, 1);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
