const vscode = require('vscode');

function registerCommands(context, session, controls) {
  const wrap = (name, fn) => vscode.commands.registerCommand(name, async (...args) => {
    try {
      await fn(...args);
    } catch (error) {
      vscode.window.showErrorMessage(`CodeGroups: ${error && error.message ? error.message : String(error)}`);
    }
  });

  context.subscriptions.push(
    wrap('codegroups.start', () => session.start()),
    wrap('codegroups.join', async () => {
      const { askForInvite } = require('./ui/invites');
      const invite = await askForInvite();
      if (invite) {
        await session.join(invite);
      }
    }),
    wrap('codegroups.leave', () => session.leave()),
    wrap('codegroups.forceFollow', () => session.toggleFollow()),
    wrap('codegroups.copyInvite', () => session.copyInvite()),
    wrap('codegroups.showControls', () => controls?.show())
  );
}

module.exports = { registerCommands };
