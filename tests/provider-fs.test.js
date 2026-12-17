const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { RemoteFileSystemProvider } = require('../src/workspace/provider');

function makeSession() {
  return {
    requests: [],
    saves: [],
    async request(op, args) {
      this.requests.push([op, args]);
      if (op === 'read') {
        if (args.offset === 0) {
          return { data: Buffer.from('hel').toString('base64'), next: 3, version: 4 };
        }
        return { data: Buffer.from('lo').toString('base64'), next: null, version: 4 };
      }
      if (op === 'list') {
        return { entries: [{ name: 'a.txt', kind: 'file' }, { name: 'src', kind: 'directory' }] };
      }
      if (op === 'stat') {
        return { kind: 'file', size: 5, mtime: 123 };
      }
      throw new Error(`unexpected ${op}`);
    },
    async save(path) {
      this.saves.push(path);
    }
  };
}

test.beforeEach(() => vscode._reset());

test('readFile follows the chunk loop and remembers the version', async () => {
  const provider = new RemoteFileSystemProvider();
  const session = makeSession();
  provider.attachSession(session);
  const uri = vscode.Uri.parse('codegroups://room/a.txt');
  const bytes = await provider.readFile(uri);
  assert.equal(Buffer.from(bytes).toString(), 'hello');
  assert.equal(provider.getVersion('a.txt'), 4);
  assert.equal(session.requests.length, 2);
  assert.equal(session.requests[0][1].offset, 0);
  assert.equal(session.requests[1][1].offset, 3);
});

test('writeFile asks the host to save and never writes bytes', async () => {
  const provider = new RemoteFileSystemProvider();
  const session = makeSession();
  provider.attachSession(session);
  await provider.writeFile(vscode.Uri.parse('codegroups://room/a.txt'), Buffer.from('ignored'));
  assert.deepEqual(session.saves, ['a.txt']);
});

test('directory listings and stats map to workspace types', async () => {
  const provider = new RemoteFileSystemProvider();
  provider.attachSession(makeSession());
  const entries = await provider.readDirectory(vscode.Uri.parse('codegroups://room/'));
  assert.deepEqual(entries, [
    ['a.txt', vscode.FileType.File],
    ['src', vscode.FileType.Directory]
  ]);
  const info = await provider.stat(vscode.Uri.parse('codegroups://room/a.txt'));
  assert.equal(info.type, vscode.FileType.File);
  assert.equal(info.size, 5);
  assert.equal(info.mtime, 123);
});

test('guest file lifecycle operations are refused', async () => {
  const provider = new RemoteFileSystemProvider();
  provider.attachSession(makeSession());
  for (const operation of ['createDirectory', 'delete', 'rename']) {
    assert.throws(() => provider[operation](), (error) => error.code === 'NoPermissions');
  }
});

test('a sized file is fetched in ordered concurrent chunks', async () => {
  const provider = new RemoteFileSystemProvider();
  const offsets = [];
  const parts = ['aaa', 'bbb', 'ccc'];
  provider.attachSession({
    async request(op, args) {
      offsets.push(args.offset);
      const index = args.offset / 3;
      return {
        data: Buffer.from(parts[index]).toString('base64'),
        next: args.offset + 3 < 9 ? args.offset + 3 : null,
        version: 1,
        size: 9
      };
    },
    async save() {}
  });
  const bytes = await provider.readFile(vscode.Uri.parse('codegroups://room/a.txt'));
  assert.equal(Buffer.from(bytes).toString(), 'aaabbbccc');
  assert.deepEqual(offsets.sort((left, right) => left - right), [0, 3, 6]);
});

test('a version change during a chunked read is rejected', async () => {
  const provider = new RemoteFileSystemProvider();
  provider.attachSession({
    async request(op, args) {
      return args.offset === 0
        ? { data: Buffer.from('aaa').toString('base64'), next: 3, version: 1, size: 6 }
        : { data: Buffer.from('bbb').toString('base64'), next: null, version: 2, size: 6 };
    },
    async save() {}
  });
  await assert.rejects(provider.readFile(vscode.Uri.parse('codegroups://room/a.txt')), /version changed/);
});

test('a read response that never advances is rejected', async () => {
  const provider = new RemoteFileSystemProvider();
  provider.attachSession({
    requests: [],
    async request() {
      return { data: Buffer.from('a').toString('base64'), next: 0, version: 1 };
    },
    async save() {}
  });
  await assert.rejects(provider.readFile(vscode.Uri.parse('codegroups://room/a.txt')), /did not advance/);
});

test('an offline or detached provider is unavailable', async () => {
  const provider = new RemoteFileSystemProvider();
  await assert.rejects(provider.readFile(vscode.Uri.parse('codegroups://room/a.txt')));
  provider.attachSession(makeSession());
  provider.setOnline(false);
  await assert.rejects(provider.readFile(vscode.Uri.parse('codegroups://room/a.txt')));
  await assert.rejects(provider.writeFile(vscode.Uri.parse('codegroups://room/a.txt'), Buffer.from('x')));
});
