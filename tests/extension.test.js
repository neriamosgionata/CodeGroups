const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const extension = require('../src/extension');

test.beforeEach(() => vscode._reset());

test('activation registers commands, status, and the file-system provider', async () => {
  const subscriptions = [];
  const context = { subscriptions, globalState: { get: () => undefined, update: async () => {} } };
  const result = await extension.activate(context);
  assert.ok(result.session);
  for (const command of [
    'codegroups.start',
    'codegroups.join',
    'codegroups.leave',
    'codegroups.forceFollow',
    'codegroups.copyInvite',
    'codegroups.showControls'
  ]) {
    assert.equal(vscode.commands.handlers.has(command), true);
  }
  assert.equal(vscode._statusItem.visible, true);
  assert.ok(subscriptions.length >= 3);
  extension.deactivate();
  for (const subscription of subscriptions) {
    subscription.dispose?.();
  }
});

test('activation in a codegroups window starts the guest session', async () => {
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.parse('codegroups://room1/') }];
  const context = {
    subscriptions: [],
    globalState: {
      get: () => 'codegroups://join/' + Buffer.from(JSON.stringify({
        v: 1,
        relay: '127.0.0.1:1',
        room: 'room1',
        relaySecret: Buffer.alloc(32).toString('base64'),
        contentSecret: Buffer.alloc(32).toString('base64')
      })).toString('base64url'),
      update: async () => {}
    }
  };
  const result = await extension.activate(context);
  assert.equal(result.session.state, 'joining');
  await result.session.leave();
});
