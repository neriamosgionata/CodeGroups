const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const hostFiles = require('../src/workspace/hostFiles');

test('missing files and directories fail visibly', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-hostfiles-'));
  const rootUri = { fsPath: base };
  try {
    await assert.rejects(hostFiles.readBytes(rootUri, 'missing.txt'), /not found/i);
    await assert.rejects(hostFiles.list(rootUri, 'missing-dir'));
    await assert.rejects(hostFiles.stat(rootUri, 'missing.txt'));
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a directory stat and a nested file read work', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-hostfiles-'));
  await fs.mkdir(path.join(base, 'src'));
  await fs.writeFile(path.join(base, 'src', 'app.js'), 'code', 'utf8');
  const rootUri = { fsPath: base };
  try {
    const directory = await hostFiles.stat(rootUri, 'src');
    assert.equal(directory.kind, 'directory');
    assert.equal((await hostFiles.readBytes(rootUri, 'src/app.js')).toString(), 'code');
    const entries = await hostFiles.list(rootUri, 'src');
    assert.deepEqual(entries.map((entry) => entry.name), ['app.js']);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a symlink that resolves inside the root is allowed; one outside is rejected', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-hostfiles-'));
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside.txt');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'a.txt'), 'a', 'utf8');
  await fs.writeFile(outside, 'secret', 'utf8');
  await fs.symlink(path.join(root, 'a.txt'), path.join(root, 'inside-link.txt'));
  await fs.symlink(outside, path.join(root, 'outside-link.txt'));
  const rootUri = { fsPath: root };
  try {
    assert.equal((await hostFiles.readBytes(rootUri, 'inside-link.txt')).toString(), 'a');
    await assert.rejects(hostFiles.readBytes(rootUri, 'outside-link.txt'), /escapes/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
