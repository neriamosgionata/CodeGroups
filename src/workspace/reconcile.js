const vscode = require('vscode');
const { diff } = require('./syncEngine');

async function reconcileDocument(entry, target, { retryDelayMs = 0 } = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = entry.document.getText();
    if (current === target) {
      return true;
    }
    const change = diff(current, target);
    if (!change) {
      return true;
    }
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      entry.uri,
      new vscode.Range(entry.document.positionAt(change.start), entry.document.positionAt(change.end)),
      change.text
    );
    if (await vscode.workspace.applyEdit(edit)) {
      return true;
    }
    if (retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  return entry.document.getText() === target;
}

module.exports = { reconcileDocument };
