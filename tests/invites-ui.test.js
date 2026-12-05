const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { copyInvite, askForInvite } = require('../src/ui/invites');

test.beforeEach(() => vscode._reset());

test('copyInvite puts the invite on the clipboard', async () => {
  await copyInvite('codegroups://join/abc');
  assert.equal(vscode.env.clipboard.text, 'codegroups://join/abc');
});

test('askForInvite trims the pasted value and treats empty as cancel', async () => {
  vscode._inputBoxValue = '  codegroups://join/abc  ';
  assert.equal(await askForInvite(), 'codegroups://join/abc');
  vscode._inputBoxValue = '';
  assert.equal(await askForInvite(), null);
});
