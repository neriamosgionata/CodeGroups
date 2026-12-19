const vscode = require('vscode');
const { applyContentChanges, applyOp, applySnapshot, createState, recordLocal } = require('./syncEngine');
const { randomHex } = require('../../shared/crypto');
const { reconcileDocument } = require('./reconcile');
const { pathFor } = require('./providerCore');

class RemoteDocuments {
  constructor({ send, onLocalEdit }) {
    this.send = send;
    this.onLocalEdit = onLocalEdit;
    this.entries = new Map();
    this.byUri = new Map();
    this.online = true;
    this.counter = 0;
    this.idPrefix = randomHex(8);
    this.subscription = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
    this.closeSubscription = vscode.workspace.onDidCloseTextDocument((document) => {
      if (document.uri.scheme === 'codegroups') {
        this.entries.delete(pathFor(document.uri));
        this.byUri.delete(document.uri.toString());
      }
    });
  }

  attach(document, version = 0) {
    const path = pathFor(document.uri);
    if (this.entries.has(path)) {
      return this.entries.get(path);
    }
    const state = createState(document.getText());
    state.version = version;
    state.floor = version;
    const entry = {
      path,
      uri: document.uri,
      document,
      state,
      queue: Promise.resolve()
    };
    this.entries.set(path, entry);
    this.byUri.set(document.uri.toString(), entry);
    return entry;
  }

  onChange(event) {
    if (!this.online) {
      return;
    }
    const entry = this.byUri.get(event.document.uri.toString()) || null;
    if (!entry || event.contentChanges.length === 0) {
      return;
    }
    if (event.document.getText() === entry.state.text) {
      return;
    }
    const text = applyContentChanges(entry.state.text, event.contentChanges);
    if (text === entry.state.text) {
      return;
    }
    this.counter += 1;
    const ops = recordLocal(entry.state, text, `${this.idPrefix}-${this.counter}`);
    if (ops) {
      for (const op of ops) {
        this.send({ k: 'op', path: entry.path, op });
      }
      if (this.onLocalEdit) {
        this.onLocalEdit(entry.path);
      }
    }
  }

  serialize(entry, work) {
    const run = entry.queue.then(work, work);
    entry.queue = run.catch(() => {});
    return run;
  }

  onRemoteOp(path, op) {
    const entry = this.entries.get(path);
    if (!entry) {
      return Promise.resolve();
    }
    return this.serialize(entry, async () => {
      if (op.baseVersion !== entry.state.version) {
        this.send({ k: 'resync', path });
        return;
      }
      const result = applyOp(entry.state, op);
      if (result.snapshot) {
        applySnapshot(entry.state, result.snapshot);
        await reconcileDocument(entry, result.snapshot.text);
        return;
      }
      if (result.op) {
        await reconcileDocument(entry, result.text);
      }
    });
  }

  onSnapshot(path, text, version) {
    const entry = this.entries.get(path);
    if (!entry) {
      return Promise.resolve();
    }
    return this.serialize(entry, async () => {
      applySnapshot(entry.state, { text, version });
      await reconcileDocument(entry, text);
    });
  }

  setOnline(online) {
    this.online = online;
  }

  openEntries() {
    return [...this.entries.values()];
  }

  dispose() {
    this.subscription.dispose();
    this.closeSubscription.dispose();
    this.entries.clear();
    this.byUri.clear();
  }
}

module.exports = { RemoteDocuments };
