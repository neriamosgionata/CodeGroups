const vscode = require('vscode');

async function copyInvite(invite) {
  await vscode.env.clipboard.writeText(invite);
  vscode.window.showInformationMessage('CodeGroups invite copied to the clipboard. Send it to your guest.');
}

async function askForInvite() {
  const value = await vscode.window.showInputBox({
    title: 'Join a CodeGroups session',
    prompt: 'Paste the invite from the host.',
    ignoreFocusOut: true,
    password: true
  });
  if (!value) {
    return null;
  }
  return value.trim();
}

module.exports = { copyInvite, askForInvite };
