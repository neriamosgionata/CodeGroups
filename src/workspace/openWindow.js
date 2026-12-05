const vscode = require('vscode');

const KEY_PREFIX = 'codegroups.invite.';

function inviteKey(room) {
  return `${KEY_PREFIX}${room}`;
}

async function parkInvite(context, invite, room) {
  await context.globalState.update(inviteKey(room), invite);
}

function readParkedInvite(context, room) {
  return context.globalState.get(inviteKey(room));
}

async function openRemoteWindow(room) {
  const uri = vscode.Uri.parse(`codegroups://${room}/`);
  await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
}

module.exports = { inviteKey, openRemoteWindow, parkInvite, readParkedInvite };
