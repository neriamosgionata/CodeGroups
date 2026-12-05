const vscode = require('vscode');
const { applyOp, createState, diff, recordLocal, snapshot } = require('./syncEngine');
const { ensureWritable, readBytes, saveThroughDocument } = require('./hostFiles');
const { isGuestWritable } = require('../util/paths');

function probablyBinary(buffer) {
  const limit = Math.min(buffer.length, 8192);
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
    this.counter = 0;
    this.subscription = vscode.workspace.onDidChangeTextDocument((event) => this.onChange(event));
  }

  uriFor(relative) {
    return vscode.Uri.joinPath(this.rootUri, ...relative.split('/'));
  }

  entryForDocument(document) {
    for (const entry of this.entries.values()) {
      if (entry.uri.toString() === document.uri.toString()) {
        return entry;
      }
    }
    return null;
  }

  async entry(relative) {
    const existing = this.entries.get(relative);
    if (existing) {
      return existing;
    }
    const uri = this.uriFor(relative);
    const document = await vscode.workspace.openTextDocument(uri);
    const entry = {
      relative,
      uri: document.uri,
      document,
      state: createState(document.getText()),
      queue: Promise.resolve()
    };
    this.entries.set(relative, entry);
    return entry;
  }

  onChange(event) {
    const entry = this.entryForDocument(event.document);
    if (!entry || event.contentChanges.length === 0) {
      return;
    }
    const text = event.document.getText();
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
      const reconciled = await this.reconcile(entry, result.text);
      if (!reconciled) {
        return { snapshot: snapshot(entry.state) };
      }
      return { ack: result.version, op: result.op };
    });
  }

  async reconcile(entry, target) {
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
      const applied = await vscode.workspace.applyEdit(edit);
      if (applied) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return entry.document.getText() === target;
  }

  async read(relative) {
    const entry = this.entries.get(relative);
    if (entry) {
      return { bytes: Buffer.from(entry.document.getText(), 'utf8'), version: entry.state.version, text: true };
    }
    const bytes = await readBytes(this.rootUri, relative);
    if (probablyBinary(bytes)) {
      return { bytes, version: 0, text: false };
    }
    const opened = await this.entry(relative);
    return { bytes: Buffer.from(opened.document.getText(), 'utf8'), version: opened.state.version, text: true };
  }

  async save(relative) {
    await ensureWritable(relative);
    const entry = await this.entry(relative);
    return saveThroughDocument(entry.document);
  }

  async snapshot(relative) {
    const entry = await this.entry(relative);
    return { text: entry.document.getText(), version: entry.state.version };
  }

  dispose() {
    this.subscription.dispose();
    this.entries.clear();
  }
}

module.exports = { DocumentAuthority, probablyBinary };
