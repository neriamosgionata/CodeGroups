const vscode = require('vscode');
const { applyContentChanges, applyOp, applySnapshot, createState, recordLocal } = require('./syncEngine');
const { reconcileDocument } = require('./reconcile');
const { pathFor } = require('./providerCore');

class RemoteDocuments {
  constructor({ send }) {
    this.send = send;
    this.entries = new Map();
    this.online = true;
    this.counter = 0;
    this.subscription = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
  }

  attach(document, version) {
    const path = pathFor(document.uri);
    if (this.entries.has(path)) {
      return this.entries.get(path);
    }
    const entry = {
      path,
      uri: document.uri,
      document,
      state: createState(document.getText()),
      confirmedVersion: version || 0,
      queue: Promise.resolve()
    };
    this.entries.set(path, entry);
    return entry;
  }

  onChange(event) {
    if (!this.online) {
      return;
    }
    let entry = null;
    for (const candidate of this.entries.values()) {
      if (candidate.uri.toString() === event.document.uri.toString()) {
        entry = candidate;
        break;
      }
    }
    if (!entry || event.contentChanges.length === 0) {
      return;
    }
    const text = applyContentChanges(entry.state.text, event.contentChanges);
    if (text === entry.state.text) {
      return;
    }
    this.counter += 1;
    const ops = recordLocal(entry.state, text, `guest-${this.counter}`);
    if (ops) {
      for (const op of ops) {
        this.send({ k: 'op', path: entry.path, op });
      }
    }
  }

  async onRemoteOp(path, op) {
    const entry = this.entries.get(path);
    if (!entry) {
      return;
    }
    const result = applyOp(entry.state, op);
    if (result.snapshot) {
      await this.onSnapshot(path, result.snapshot.text, result.snapshot.version);
      return;
    }
    if (result.op) {
      await reconcileDocument(entry, result.text);
    }
  }

  onAck(path, opId, version) {
    const entry = this.entries.get(path);
    if (entry) {
      entry.confirmedVersion = Math.max(entry.confirmedVersion, version);
    }
  }

  async onSnapshot(path, text, version) {
    const entry = this.entries.get(path);
    if (!entry) {
      return;
    }
    applySnapshot(entry.state, { text, version });
    await reconcileDocument(entry, text);
  }

  setOnline(online) {
    this.online = online;
  }

  openEntries() {
    return [...this.entries.values()];
  }

  dispose() {
    this.subscription.dispose();
    this.entries.clear();
  }
}

module.exports = { RemoteDocuments };
