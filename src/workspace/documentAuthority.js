const vscode = require('vscode');
const { applyContentChanges, applyOp, createState, recordLocal, snapshot } = require('./syncEngine');
const { reconcileDocument } = require('./reconcile');
const { contained, ensureWritable, HEAD_BYTES, readBytes, readHead, saveThroughDocument } = require('./hostFiles');
const { isGuestWritable, normalizeRelative } = require('../util/paths');

function probablyBinary(buffer) {
  const limit = Math.min(buffer.length, HEAD_BYTES);
  for (let index = 0; index < limit; index += 1) {
    if (buffer[index] === 0) {
      return true;
    }
  }
  return false;
}

class DocumentAuthority {
  constructor({ rootUri, onOp }) {
    this.rootUri = rootUri;
    this.onOp = onOp;
    this.entries = new Map();
    this.byUri = new Map();
    this.counter = 0;
    this.subscription = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
  }

  uriFor(relative) {
    return vscode.Uri.joinPath(this.rootUri, ...normalizeRelative(relative).split('/'));
  }

  entryForDocument(document) {
    return this.byUri.get(document.uri.toString()) || null;
  }

  async entry(relative) {
    const rel = normalizeRelative(relative);
    const existing = this.entries.get(rel);
    if (existing) {
      return existing;
    }
    await contained(this.rootUri, rel);
    const uri = this.uriFor(rel);
    const document = await vscode.workspace.openTextDocument(uri);
    const entry = {
      relative: rel,
      uri: document.uri,
      document,
      state: createState(document.getText()),
      queue: Promise.resolve()
    };
    this.entries.set(rel, entry);
    this.byUri.set(entry.uri.toString(), entry);
    return entry;
  }

  onChange(event) {
    const entry = this.entryForDocument(event.document);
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
    const ops = recordLocal(entry.state, text, `host-${this.counter}`);
    if (ops) {
      for (const op of ops) {
        this.onOp({ path: entry.relative, op });
      }
    }
  }

  serialize(entry, work) {
    const run = entry.queue.then(work, work);
    entry.queue = run.catch(() => {});
    return run;
  }

  async apply(relative, op) {
    if (!isGuestWritable(relative)) {
      return { error: 'not-writable' };
    }
    const entry = await this.entry(relative);
    return this.serialize(entry, async () => {
      const result = applyOp(entry.state, op);
      if (result.snapshot) {
        return { snapshot: result.snapshot };
      }
      if (result.duplicate || result.noop) {
        return { ack: result.version };
      }
      const reconciled = await reconcileDocument(entry, result.text, { retryDelayMs: 5 });
      if (!reconciled) {
        return { snapshot: snapshot(entry.state) };
      }
      return { ack: result.version, op: result.op };
    });
  }

  async read(relative) {
    const rel = normalizeRelative(relative);
    const entry = this.entries.get(rel);
    if (entry) {
      return { bytes: Buffer.from(entry.document.getText(), 'utf8'), version: entry.state.version };
    }
    const head = await readHead(this.rootUri, rel);
    if (probablyBinary(head)) {
      return { bytes: await readBytes(this.rootUri, rel), version: 0 };
    }
    const opened = await this.entry(rel);
    return { bytes: Buffer.from(opened.document.getText(), 'utf8'), version: opened.state.version };
  }

  async save(relative) {
    await ensureWritable(relative);
    const entry = await this.entry(relative);
    return this.serialize(entry, () => saveThroughDocument(entry.document));
  }

  async snapshot(relative) {
    const entry = await this.entry(relative);
    return { text: entry.document.getText(), version: entry.state.version };
  }

  dispose() {
    this.subscription.dispose();
    this.entries.clear();
    this.byUri.clear();
  }
}

module.exports = { DocumentAuthority };
