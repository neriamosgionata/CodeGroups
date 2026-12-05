const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const hostFiles = require('../src/workspace/hostFiles');

test('host file access stays inside the workspace root', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-'));
  const root = path.join(base, 'root');
  const sibling = path.join(base, 'root-evil');
  await fs.mkdir(root);
  await fs.mkdir(sibling);
  await fs.writeFile(path.join(root, 'a.txt'), 'hello');
  await fs.writeFile(path.join(sibling, 'secret.txt'), 'nope');
  await fs.symlink(path.join(sibling, 'secret.txt'), path.join(root, 'link.txt'));
  const rootUri = { fsPath: root };

  try {
    assert.equal((await hostFiles.readBytes(rootUri, 'a.txt')).toString(), 'hello');
    await assert.rejects(hostFiles.readBytes(rootUri, '../root-evil/secret.txt'));
    await assert.rejects(hostFiles.readBytes(rootUri, '/etc/passwd'));
    await assert.rejects(hostFiles.readBytes(rootUri, 'link.txt'));

    const entries = await hostFiles.list(rootUri, '');
    assert.ok(entries.some((entry) => entry.name === 'a.txt'));

    const info = await hostFiles.stat(rootUri, 'a.txt');
    assert.equal(info.kind, 'file');
    assert.equal(info.size, 5);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
