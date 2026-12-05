const { registerCommands } = require('./commands');
const { Session } = require('./session/session');
const { attachStatusBar } = require('./ui/statusBar');

function activate(context) {
  const status = attachStatusBar(context);
  const session = new Session(context);
  session.status = status;
  registerCommands(context, session);
  context.subscriptions.push({ dispose: () => session.dispose() });
  return { session };
}

function deactivate() {}

module.exports = { activate, deactivate };
