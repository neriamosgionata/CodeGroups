const vscode = require('vscode');

class StatusBar {
  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.item.command = 'codegroups.start';
    this.item.show();
    this.set('idle');
  }

  set(state, detail) {
    const labels = {
      idle: '$(broadcast) CodeGroups',
      hosting: '$(broadcast) CodeGroups: hosting',
      joining: '$(sync~spin) CodeGroups: joining',
      connected: '$(broadcast) CodeGroups: connected',
      offline: '$(debug-disconnect) CodeGroups: offline'
    };
    this.item.text = labels[state] || labels.idle;
    this.item.tooltip = detail || 'CodeGroups shared editing';
    this.item.command = state === 'idle' ? 'codegroups.start' : 'codegroups.showControls';
  }

  dispose() {
    this.item.dispose();
  }
}

let singleton = null;

function attachStatusBar(context) {
  if (!singleton) {
    singleton = new StatusBar();
    context.subscriptions.push(singleton);
  }
  return singleton;
}

module.exports = { attachStatusBar };
