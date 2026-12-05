const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { Session } = require('../src/session/session');
const { RemoteFileSystemProvider } = require('../src/workspace/provider');
const { createRelay } = require('../relay/server');
const { parseInvite } = require('../src/session/invite');
const { inviteKey } = require('../src/workspace/openWindow');
const { randomSecret } = require('../shared/crypto');

const secret = randomSecret();
const relays = [];
const activeSessions = [];

function context(store = new Map()) {
  return {
    globalState: {
      get(key) {
        return store.get(key);
      },
      async update(key, value) {
        store.set(key, value);
      }
    },
    subscriptions: []
  };
}

async function startRelay() {
  const relay = createRelay({ secret, graceMs: 3000 });
  const address = await relay.listen(0, '127.0.0.1');
  relays.push(relay);
  return address.port;
}

function waitFor(predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('timed out'));
      }
    }, 20);
  });
}

test.afterEach(async () => {
  for (const session of activeSessions.splice(0)) {
    try {
      await session.leave();
    } catch {}
  }
  vscode._reset();
  await Promise.all(relays.splice(0).map((relay) => relay.close()));
});

test('join parks the invite and opens a dedicated window', async () => {
  vscode._reset();
  const calls = [];
  vscode.commands.registerCommand('vscode.openFolder', (uri, options) => calls.push({ uri, options }));
  const store = new Map();
  const session = new Session(context(store));
  const invite = `codegroups://join/${Buffer.from(JSON.stringify({
    v: 1,
    relay: 'relay.example:8787',
    room: 'room1',
    relaySecret: secret,
    contentSecret: randomSecret()
  })).toString('base64url')}`;
  await session.join(invite);
  assert.equal(store.get(inviteKey('room1')), invite);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].uri.toString(), 'codegroups://room1/');
  assert.deepEqual(calls[0].options, { forceNewWindow: true });
});

test('a guest re-handshakes after the host reconnects within the grace window', async () => {
  vscode._reset();
  const port = await startRelay();
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-reconnect-'));
  const root = path.join(base, 'root');
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, 'a.txt'), 'abc', 'utf8');

  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(root) }];
  vscode._setConfig({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, displayName: 'Host' });
  const host = new Session(context());
  activeSessions.push(host);
  await host.start();
  const invite = vscode.env.clipboard.text;
  const parsed = parseInvite(invite);

  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.parse(`codegroups://${parsed.room}/`) }];
  const guest = new Session(context(new Map([[inviteKey(parsed.room), invite]])));
  activeSessions.push(guest);
  const guestStates = [];
  guest.status = { set: (state) => guestStates.push(state) };
  await guest.startGuestFromWindow();
  await waitFor(() => guestStates.includes('connected'));

  host.client.socket.destroy();
  await waitFor(() => guestStates.filter((state) => state === 'connected').length >= 2, 8000);
  assert.ok(guestStates.includes('offline'));
  assert.equal(guest.state, 'connected');

  await fs.rm(base, { recursive: true, force: true });
});

test('a host and guest session exchange an edit and a save over the relay', async () => {
  vscode._reset();
  const port = await startRelay();
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-e2e-'));
  const root = path.join(base, 'root');
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, 'a.txt'), 'abc', 'utf8');

  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(root) }];
  vscode._setConfig({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, displayName: 'Host' });

  const host = new Session(context());
  activeSessions.push(host);
  const hostStates = [];
  host.status = { set: (state) => hostStates.push(state) };
  await host.start();
  assert.ok(hostStates.includes('hosting'));
  await assert.rejects(host.toggleFollow(), /Open a file/);
  const invite = vscode.env.clipboard.text;
  assert.ok(invite.startsWith('codegroups://join/'));
  const parsed = parseInvite(invite);

  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.parse(`codegroups://${parsed.room}/`) }];
  const provider = new RemoteFileSystemProvider();
  vscode.workspace.registerFileSystemProvider('codegroups', provider, { isCaseSensitive: true });
  const guestStore = new Map([[inviteKey(parsed.room), invite]]);
  const guest = new Session(context(guestStore));
  activeSessions.push(guest);
  guest.provider = provider;
  const guestStates = [];
  guest.status = { set: (state) => guestStates.push(state) };
  await guest.startGuestFromWindow();
  await waitFor(() => guestStates.includes('connected'));

  const guestUri = vscode.Uri.parse(`codegroups://${parsed.room}/a.txt`);
  const bytes = await provider.readFile(guestUri);
  assert.equal(Buffer.from(bytes).toString(), 'abc');

  const guestDocument = await vscode.workspace.openTextDocument(guestUri);
  guestDocument.setText('abcX');
  vscode._emitChange(guestDocument, [{ rangeOffset: 3, rangeLength: 0, text: 'X' }]);

  const hostUri = vscode.Uri.file(path.join(root, 'a.txt'));
  await waitFor(() => {
    const document = vscode._docs.get(hostUri.toString());
    return document && document.getText() === 'abcX';
  });

  await provider.writeFile(guestUri, Buffer.from('abcX'));
  assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'abcX');

  const hostDocument = vscode._docs.get(hostUri.toString());
  const originalSave = hostDocument.save;
  hostDocument.isDirty = true;
  hostDocument.save = async () => false;
  await assert.rejects(provider.writeFile(guestUri, Buffer.from('abcX')), /could not save/);
  hostDocument.save = originalSave;

  const entries = await provider.readDirectory(vscode.Uri.parse(`codegroups://${parsed.room}/`));
  assert.ok(entries.some(([name]) => name === 'a.txt'));
  const info = await provider.stat(hostUri.with({ scheme: 'codegroups', authority: parsed.room, path: '/a.txt' }));
  assert.equal(info.type, vscode.FileType.File);

  const hostEditor = await vscode.window.showTextDocument(hostDocument);
  const guestEditor = await vscode.window.showTextDocument(guestDocument);
  vscode._fireVisible([hostEditor]);

  vscode._fireSelection(guestEditor, new vscode.Selection(new vscode.Position(0, 1), new vscode.Position(0, 2)));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.ok(hostEditor.decorations.size > 0, 'host renders the guest cursor');

  vscode.window.activeTextEditor = hostEditor;
  await host.toggleFollow();
  await waitFor(() => vscode.window.activeTextEditor?.document.uri.scheme === 'codegroups');
  await host.toggleFollow();

  const guestClient = guest.client;
  guestClient.socket.destroy();
  await waitFor(() => guestStates.filter((state) => state === 'connected').length >= 2, 6000);
  await waitFor(() => guestDocument.getText() === 'abcX');

  await guest.leave();
  await host.leave();
  await fs.rm(base, { recursive: true, force: true });
});
