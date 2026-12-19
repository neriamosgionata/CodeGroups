const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { Session } = require('../src/session/session');

function context() {
  const store = new Map();
  return {
    globalState: {
      get: (key) => store.get(key),
      async update(key, value) {
        store.set(key, value);
      }
    }
  };
}

test.beforeEach(() => vscode._reset());

test('start requires a local folder and a relay configuration', async () => {
  vscode._setConfig({ relayUrl: '', relaySecret: '' });
  const session = new Session(context());
  await assert.rejects(session.start(), /relayUrl/);

  vscode._setConfig({ relayUrl: '127.0.0.1:1', relaySecret: Buffer.alloc(32).toString('base64') });
  vscode.workspace.workspaceFolders = [];
  await assert.rejects(session.start(), /local folder/);
});

test('start fails with a visible error when the relay does not answer', async () => {
  vscode._setConfig({ relayUrl: '127.0.0.1:1', relaySecret: Buffer.alloc(32).toString('base64') });
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(os.tmpdir()) }];
  const session = new Session(context());
  session.connectTimeoutMs = 60;
  await assert.rejects(session.start(), /did not answer/);
  assert.equal(session.client, null);
  assert.equal(session.state, 'idle');
});

test('copyInvite without a session invite is refused', async () => {
  const session = new Session(context());
  await assert.rejects(session.copyInvite(), /no session invite/);
});

test('toggleFollow without a hosted session is refused', async () => {
  const session = new Session(context());
  await assert.rejects(session.toggleFollow(), /Only the host/);
});

test('leave from idle is a no-op and returns to idle', async () => {
  const session = new Session(context());
  await session.leave();
  assert.equal(session.state, 'idle');
});
