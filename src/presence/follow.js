const vscode = require('vscode');
const { initialFollowState, reduceFollow } = require('./followReducer');

class FollowController {
  constructor({ resolveUri, onNotice }) {
    this.resolveUri = resolveUri;
    this.onNotice = onNotice;
    this.state = initialFollowState();
    this.message = null;
    this.pinning = false;
    this.subscriptions = [];
    this.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => this.reassert()));
    this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(() => this.reassert()));
  }

  async apply(message) {
    if (!message.active) {
      this.release();
      return;
    }
    this.state = reduceFollow(this.state, {
      type: 'activate',
      path: message.path,
      selection: message.selection
    });
    this.message = message;
    await this.pin(message);
  }

  async pin(message) {
    if (this.pinning) {
      return;
    }
    this.pinning = true;
    try {
      const uri = this.resolveUri(message.path);
      const active = vscode.window.activeTextEditor;
      let editor;
      if (active && active.document.uri.toString() === uri.toString()) {
        editor = active;
      } else {
        const document = await vscode.workspace.openTextDocument(uri);
        editor = await vscode.window.showTextDocument(document, { preview: false, preserveFocus: true });
      }
      const line = Math.max(0, Math.min(message.selection.active, editor.document.lineCount - 1));
      const position = new vscode.Position(line, 0);
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    } catch {
      this.state = reduceFollow(this.state, { type: 'target-missing' });
      this.message = null;
      if (this.onNotice) {
        this.onNotice('The host is on a file this window cannot open.');
      }
    } finally {
      this.pinning = false;
    }
  }

  async reassert() {
    if (!this.state.active || !this.message || this.pinning) {
      return;
    }
    await this.pin(this.message);
  }

  release() {
    this.state = reduceFollow(this.state, { type: 'release' });
    this.message = null;
  }

  dispose() {
    for (const subscription of this.subscriptions.splice(0)) {
      subscription.dispose();
    }
  }
}

module.exports = { FollowController };
