const vscode = require('vscode');
const { registerCommands } = require('./commands');
const { Session } = require('./session/session');
const { attachStatusBar } = require('./ui/statusBar');
const { RemoteFileSystemProvider } = require('./workspace/provider');

async function activate(context) {
  const status = attachStatusBar(context);
  const session = new Session(context);
  session.status = status;

  const provider = new RemoteFileSystemProvider();
  session.provider = provider;
  context.subscriptions.push(
    vscode.workspace.registerFileSystemProvider('codegroups', provider, {
      isCaseSensitive: true,
      isReadonly: false
    })
  );

  registerCommands(context, session);
  context.subscriptions.push({ dispose: () => session.dispose() });

  const remote = (vscode.workspace.workspaceFolders || []).find((folder) => folder.uri.scheme === 'codegroups');
  if (remote) {
    try {
      await session.startGuestFromWindow();
    } catch (error) {
      vscode.window.showErrorMessage(`CodeGroups: ${error.message}`);
    }
  }

  return { session };
}

function deactivate() {}

module.exports = { activate, deactivate };
