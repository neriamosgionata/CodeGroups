const fs = require('node:fs');
const path = require('node:path');
const { mock } = require('bun:test');

function normalizePath(value) {
  const text = String(value || '').replace(/\\/g, '/');
  return text.startsWith('/') ? text : `/${text}`;
}

class Uri {
  constructor(scheme, authority, pathValue) {
    this.scheme = scheme;
    this.authority = authority || '';
    this.path = normalizePath(pathValue);
    this.fsPath = this.path;
  }

  static file(fsPath) {
    return new Uri('file', '', fsPath);
  }

  static parse(value) {
    const match = /^([a-z][a-z0-9+.-]*):\/\/([^/]*)(.*)$/i.exec(String(value));
    if (!match) {
      throw new Error(`Invalid URI: ${value}`);
    }
    return new Uri(match[1], match[2], match[3] || '/');
  }

  static from(parts) {
    return new Uri(parts.scheme, parts.authority || '', parts.path || '/');
  }

  static joinPath(base, ...parts) {
    const joined = [base.path, ...parts].join('/').replace(/\/+/g, '/');
    return new Uri(base.scheme, base.authority, joined);
  }

  with(change) {
    return new Uri(
      change.scheme ?? this.scheme,
      change.authority ?? this.authority,
      change.path ?? this.path
    );
  }

  toString() {
    if (this.scheme === 'file') {
      return `file://${this.path}`;
    }
    return `${this.scheme}://${this.authority}${this.path}`;
  }
}

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
}

class Range {
  constructor(start, end, endLine, endCharacter) {
    if (typeof start === 'number') {
      this.start = new Position(start, end);
      this.end = new Position(endLine ?? start, endCharacter ?? end);
    } else {
      this.start = start;
      this.end = end;
    }
  }
}

class Selection {
  constructor(anchor, active) {
    this.anchor = anchor;
    this.active = active;
  }
}

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (listener) => {
      this.listeners.push(listener);
      return { dispose: () => {} };
    };
  }

  fire(value) {
    for (const listener of this.listeners) {
      listener(value);
    }
  }
}

class WorkspaceEdit {
  constructor() {
    this.ops = [];
  }

  replace(uri, range, text) {
    this.ops.push({ uri, range, text });
  }

  delete(uri, range) {
    this.ops.push({ uri, range, text: '' });
  }
}

class Disposable {
  constructor(fn) {
    this.fn = fn;
  }

  dispose() {
    this.fn?.();
  }

  static from(...items) {
    return { dispose: () => items.forEach((item) => item.dispose?.()) };
  }
}

class FileSystemError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }

  static Unavailable(message) {
    return new FileSystemError(message, 'Unavailable');
  }

  static NoPermissions(message) {
    return new FileSystemError(message, 'NoPermissions');
  }

  static FileNotFound(message) {
    return new FileSystemError(message, 'FileNotFound');
  }
}

function createVscode() {
  const docs = new Map();
  const files = new Map();
  const decorations = [];
  const editors = [];
  const providers = new Map();
  const config = {};
  const changes = new EventEmitter();
  const opens = new EventEmitter();
  const closes = new EventEmitter();
  const activeChanges = new EventEmitter();
  const selectionChanges = new EventEmitter();
  const visibleChanges = new EventEmitter();
  const applied = [];

  function makeDocument(uri, text) {
    const doc = {
      uri,
      fileName: uri.path,
      isDirty: false,
      version: 1,
      getText() {
        return text;
      },
      lineAt(lineNumber) {
        const line = text.split(/\r?\n/)[lineNumber] ?? '';
        return { text: line };
      },
      get lineCount() {
        return text.split(/\r?\n/).length;
      },
      positionAt(offset) {
        let remaining = Math.max(0, Math.min(offset, text.length));
        let line = 0;
        while (line < text.split(/\r?\n/).length) {
          const current = text.split(/\r?\n/)[line];
          if (remaining <= current.length) {
            return new Position(line, remaining);
          }
          remaining -= current.length + 1;
          line += 1;
        }
        return new Position(Math.max(0, line - 1), 0);
      },
      offsetAt(position) {
        const lines = text.split(/\r?\n/);
        let offset = 0;
        for (let index = 0; index < position.line; index += 1) {
          offset += (lines[index] ?? '').length + 1;
        }
        return offset + Math.max(0, Math.min(position.character, (lines[position.line] ?? '').length));
      },
      save() {
        if (uri.scheme === 'file') {
          fs.mkdirSync(path.dirname(uri.fsPath), { recursive: true });
          fs.writeFileSync(uri.fsPath, text, 'utf8');
        }
        doc.isDirty = false;
        return Promise.resolve(true);
      },
      setText(next) {
        text = next;
        doc.version += 1;
        return doc;
      },
      _getText() {
        return text;
      }
    };
    docs.set(uri.toString(), doc);
    return doc;
  }

  async function openTextDocument(uri) {
    const existing = docs.get(uri.toString());
    if (existing) {
      opens.fire(existing);
      return existing;
    }
    if (uri.scheme === 'file') {
      const text = files.has(uri.fsPath) ? files.get(uri.fsPath) : fs.readFileSync(uri.fsPath, 'utf8');
      const doc = makeDocument(uri, text);
      opens.fire(doc);
      return doc;
    }
    const provider = providers.get(uri.scheme);
    if (!provider) {
      throw FileSystemError.Unavailable(`No provider for ${uri.scheme}`);
    }
    const bytes = await provider.readFile(uri);
    const doc = makeDocument(uri, Buffer.from(bytes).toString('utf8'));
    opens.fire(doc);
    return doc;
  }

  function offsetOf(uri, position) {
    const doc = docs.get(uri.toString());
    if (!doc) {
      throw new Error(`Unknown document ${uri.toString()}`);
    }
    return doc.offsetAt(position);
  }

  async function applyEdit(edit) {
    applied.push(edit);
    let success = true;
    for (const op of edit.ops || []) {
      const doc = docs.get(op.uri.toString());
      if (!doc) {
        success = false;
        continue;
      }
      const before = doc._getText();
      const start = offsetOf(op.uri, op.range.start);
      const end = offsetOf(op.uri, op.range.end);
      const after = before.slice(0, start) + op.text + before.slice(end);
      doc.setText(after);
      doc.isDirty = true;
      changes.fire({
        document: doc,
        contentChanges: [{ range: op.range, rangeOffset: start, rangeLength: end - start, text: op.text }]
      });
    }
    return success;
  }

  function makeEditor(doc, selection) {
    const editor = {
      document: doc,
      selection: selection || new Selection(new Position(0, 0), new Position(0, 0)),
      selections: [selection || new Selection(new Position(0, 0), new Position(0, 0))],
      decorations: new Map(),
      revealed: null,
      revealRange(range) {
        editor.revealed = range;
      },
      setDecorations(type, values) {
        editor.decorations.set(type.key, values);
      }
    };
    editors.push(editor);
    return editor;
  }

  const statusItem = {
    text: '',
    tooltip: '',
    command: '',
    visible: false,
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
    dispose() {}
  };

  const googleConfig = {
    get(key) {
      return config[key];
    }
  };

  const webviewPanels = [];

  function createPanel(viewType, title, showOptions, options) {
    const disposeListeners = [];
    const messageListeners = [];
    const panel = {
      viewType,
      title,
      showOptions,
      options,
      revealed: 0,
      disposed: false,
      webview: {
        html: '',
        onDidReceiveMessage(listener) {
          messageListeners.push(listener);
          return { dispose: () => {} };
        },
        async _emitMessage(message) {
          for (const listener of [...messageListeners]) {
            await listener(message);
          }
        }
      },
      reveal() {
        panel.revealed += 1;
      },
      onDidDispose(listener) {
        disposeListeners.push(listener);
        return { dispose: () => {} };
      },
      dispose() {
        if (panel.disposed) {
          return;
        }
        panel.disposed = true;
        for (const listener of disposeListeners.splice(0)) {
          listener();
        }
      }
    };
    webviewPanels.push(panel);
    return panel;
  }

  let decorationKey = 0;
  const fake = {
    Uri,
    Position,
    Range,
    Selection,
    WorkspaceEdit,
    Disposable,
    EventEmitter,
    FileSystemError,
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    FileChangeType: { Changed: 1, Created: 2, Deleted: 3 },
    TextEditorRevealType: { InCenter: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Active: -1, Beside: -2, One: 1 },
    OverviewRulerLane: { Left: 1, Center: 3, Right: 4 },
    workspace: {
      get workspaceFolders() {
        return fake._folders;
      },
      set workspaceFolders(value) {
        fake._folders = value;
      },
      getConfiguration() {
        return googleConfig;
      },
      onDidChangeTextDocument: changes.event,
      onDidOpenTextDocument: opens.event,
      onDidCloseTextDocument: closes.event,
      openTextDocument,
      applyEdit,
      fs: {
        async readFile(uri) {
          return Buffer.from(files.get(uri.fsPath) ?? '');
        },
        async writeFile(uri, bytes) {
          files.set(uri.fsPath, Buffer.from(bytes).toString('utf8'));
        },
        async readDirectory() {
          return [];
        },
        async stat() {
          return { type: 1, ctime: 0, mtime: 0, size: 0 };
        }
      },
      registerFileSystemProvider(scheme, provider) {
        providers.set(scheme, provider);
        return { dispose: () => providers.delete(scheme) };
      }
    },
    window: {
      activeTextEditor: null,
      visibleTextEditors: [],
      onDidChangeTextEditorSelection: selectionChanges.event,
      onDidChangeActiveTextEditor: activeChanges.event,
      onDidChangeVisibleTextEditors: visibleChanges.event,
      createStatusBarItem() {
        return statusItem;
      },
      createTextEditorDecorationType(options) {
        decorationKey += 1;
        const type = { key: decorationKey, options, dispose() {} };
        decorations.push(type);
        return type;
      },
      showTextDocument: async (doc, options = {}) => {
        const editor = makeEditor(doc, options.selection);
        fake.window.activeTextEditor = editor;
        fake.window.visibleTextEditors = [editor];
        activeChanges.fire(editor);
        visibleChanges.fire(fake.window.visibleTextEditors);
        return editor;
      },
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
      showErrorMessage: async () => undefined,
      showInputBox: async () => fake._inputBoxValue,
      createWebviewPanel(viewType, title, showOptions, options) {
        return createPanel(viewType, title, showOptions, options);
      },
      setStatusBarMessage() {}
    },
    env: {
      clipboard: {
        text: '',
        async writeText(value) {
          fake.env.clipboard.text = value;
        },
        async readText() {
          return fake.env.clipboard.text;
        }
      }
    },
    commands: {
      handlers: new Map(),
      registerCommand(name, handler) {
        fake.commands.handlers.set(name, handler);
        return { dispose: () => fake.commands.handlers.delete(name) };
      },
      async executeCommand(name, ...args) {
        const handler = fake.commands.handlers.get(name);
        if (handler) {
          return handler(...args);
        }
        return undefined;
      }
    },
    _folders: [],
    _config: config,
    _docs: docs,
    _files: files,
    _decorations: decorations,
    _editors: editors,
    _applied: applied,
    _statusItem: statusItem,
    _webviewPanels: webviewPanels,
    _inputBoxValue: '',
    _reset() {
      docs.clear();
      files.clear();
      decorations.length = 0;
      editors.length = 0;
      providers.clear();
      webviewPanels.length = 0;
      changes.listeners.length = 0;
      opens.listeners.length = 0;
      closes.listeners.length = 0;
      activeChanges.listeners.length = 0;
      selectionChanges.listeners.length = 0;
      visibleChanges.listeners.length = 0;
      applied.length = 0;
      fake._folders = [];
      fake.window.activeTextEditor = null;
      fake.window.visibleTextEditors = [];
      statusItem.text = '';
      statusItem.visible = false;
      fake.env.clipboard.text = '';
      fake._inputBoxValue = '';
      fake.commands.handlers.clear();
    },
    _setFile(fsPath, text) {
      files.set(fsPath, text);
    },
    _setConfig(values) {
      Object.assign(config, values);
    },
    _change(uri, contentChanges) {
      const doc = docs.get(uri.toString());
      if (!doc) {
        throw new Error(`Unknown document ${uri.toString()}`);
      }
      changes.fire({ document: doc, contentChanges });
    },
    _emitChange(document, contentChanges) {
      changes.fire({ document, contentChanges });
    },
    _fireSelection(editor, selection) {
      editor.selection = selection;
      editor.selections = [selection];
      selectionChanges.fire({ textEditor: editor, selections: [selection] });
    },
    _fireVisible(editorsList) {
      fake.window.visibleTextEditors = editorsList;
      visibleChanges.fire(editorsList);
    },
    _close(document) {
      closes.fire(document);
      docs.delete(document.uri.toString());
    }
  };

  return fake;
}

let installed = null;

function installVscodeMock() {
  if (!installed) {
    installed = createVscode();
    mock.module('vscode', () => installed);
  }
  return installed;
}

module.exports = { installVscodeMock };
