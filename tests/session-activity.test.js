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

function waitFor(predicate, timeoutMs = 5000) {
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

test('host and guest see each other join, view, and edit files', async () => {
  vscode._reset();
  const notices = [];
  const originalInfo = vscode.window.showInformationMessage;
  vscode.window.showInformationMessage = async (message) => {
    notices.push(String(message));
    return undefined;
  };
  const secret = randomSecret();
  const relay = createRelay({ secret, graceMs: 2000 });
  const address = await relay.listen(0, '127.0.0.1');
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-activity-'));
  const root = path.join(base, 'root');
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, 'a.txt'), 'abc', 'utf8');
  const sessions = [];
  let registration = null;

  try {
    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(root) }];
    vscode._setConfig({ relayUrl: `127.0.0.1:${address.port}`, relaySecret: secret, displayName: 'Host' });
    const host = new Session(context());
    sessions.push(host);
    await host.start();
    const invite = vscode.env.clipboard.text;
    const parsed = parseInvite(invite);

    vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.parse(`codegroups://${parsed.room}/`) }];
    const provider = new RemoteFileSystemProvider();
    registration = vscode.workspace.registerFileSystemProvider('codegroups', provider, { isCaseSensitive: true });
    const guest = new Session(context(new Map([[inviteKey(parsed.room), invite]])));
    sessions.push(guest);
    guest.provider = provider;
    vscode._setConfig({ relayUrl: `127.0.0.1:${address.port}`, relaySecret: secret, displayName: 'Alex' });
    await guest.startGuestFromWindow();

    await waitFor(() => guest.state === 'connected');
    await waitFor(() => host.participants.some((entry) => entry.name === 'Alex' && !entry.self));
    assert.ok(host.participants.some((entry) => entry.id === 'host' && entry.self));
    await waitFor(() => notices.includes('Alex joined the session.'));

    const hostUri = vscode.Uri.file(path.join(root, 'a.txt'));
    const hostDoc = await vscode.workspace.openTextDocument(hostUri);
    const guestUri = vscode.Uri.parse(`codegroups://${parsed.room}/a.txt`);
    const guestDoc = await vscode.workspace.openTextDocument(guestUri);
    await vscode.window.showTextDocument(guestDoc);
    await vscode.window.showTextDocument(hostDoc);

    await waitFor(() => host.participants.some((entry) => entry.name === 'Alex' && entry.path === 'a.txt' && !entry.editing));
    await waitFor(() => host.participants.some((entry) => entry.id === 'host' && entry.path === 'a.txt'));
    await waitFor(() => guest.participants.some((entry) => entry.self && entry.path === 'a.txt'));
    await waitFor(() => guest.participants.some((entry) => entry.id === 'host' && entry.path === 'a.txt'));

    guestDoc.setText('abcX');
    vscode._emitChange(guestDoc, [{ rangeOffset: 3, rangeLength: 0, text: 'X' }]);
    await waitFor(() => host.participants.some((entry) => entry.name === 'Alex' && entry.editing && entry.path === 'a.txt'));

    await waitFor(() => hostDoc.getText() === 'abcX');
    hostDoc.setText('abcXY');
    vscode._emitChange(hostDoc, [{ rangeOffset: 4, rangeLength: 0, text: 'Y' }]);
    await waitFor(() => guest.participants.some((entry) => entry.id === 'host' && entry.editing && entry.path === 'a.txt'));

    await guest.leave();
    await waitFor(() => notices.includes('Alex left the session.'));
    assert.equal(host.participants.some((entry) => entry.name === 'Alex'), false);
  } finally {
    for (const session of sessions) {
      try {
        await session.leave();
      } catch {}
    }
    registration?.dispose();
    vscode.window.showInformationMessage = originalInfo;
    await relay.close();
    await fs.rm(base, { recursive: true, force: true });
  }
});
