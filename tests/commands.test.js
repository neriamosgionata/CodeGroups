const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { registerCommands } = require('../src/commands');

function fakeSession() {
  const calls = [];
  return {
    calls,
    async start() {
      calls.push('start');
    },
    async join(invite) {
      calls.push(`join:${invite}`);
    },
    async leave() {
      calls.push('leave');
    },
    async toggleFollow() {
      calls.push('follow');
    },
    async copyInvite() {
      calls.push('copyInvite');
    }
  };
}

test.beforeEach(() => vscode._reset());

test('every command delegates to the session', async () => {
  const session = fakeSession();
  const controls = { shown: 0, show() { this.shown += 1; } };
  const context = { subscriptions: [] };
  registerCommands(context, session, controls);

  await vscode.commands.executeCommand('codegroups.start');
  vscode._inputBoxValue = 'codegroups://join/abc';
  await vscode.commands.executeCommand('codegroups.join');
  await vscode.commands.executeCommand('codegroups.leave');
  await vscode.commands.executeCommand('codegroups.forceFollow');
  await vscode.commands.executeCommand('codegroups.copyInvite');
  await vscode.commands.executeCommand('codegroups.showControls');

  assert.deepEqual(session.calls, ['start', 'join:codegroups://join/abc', 'leave', 'follow', 'copyInvite']);
  assert.equal(controls.shown, 1);
});

test('a cancelled join prompt does not reach the session', async () => {
  const session = fakeSession();
  registerCommands({ subscriptions: [] }, session);
  vscode._inputBoxValue = '';
  await vscode.commands.executeCommand('codegroups.join');
  assert.deepEqual(session.calls, []);
});

test('a command error is surfaced instead of thrown', async () => {
  const session = {
    async start() {
      throw new Error('boom');
    },
    async join() {},
    async leave() {},
    async toggleFollow() {},
    async copyInvite() {}
  };
  registerCommands({ subscriptions: [] }, session);
  await assert.doesNotReject(vscode.commands.executeCommand('codegroups.start'));
});
