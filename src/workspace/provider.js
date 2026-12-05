const vscode = require('vscode');
const { decodeRead, pathFor } = require('./providerCore');

function relativeOf(uri) {
  const pathText = String(uri.path || '').replace(/^\/+/, '');
  return pathText ? pathFor(uri) : '';
}

class RemoteFileSystemProvider {
  constructor() {
    this.session = null;
    this.online = true;
    this.versions = new Map();
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeFile = this.emitter.event;
  }

  attachSession(session) {
    this.session = session;
    this.online = true;
  }

  detachSession() {
    this.session = null;
    this.online = false;
  }

  setOnline(online) {
    this.online = online;
  }

  getVersion(relative) {
    return this.versions.get(relative) || 0;
  }

  requireSession() {
    if (!this.session) {
      throw vscode.FileSystemError.Unavailable('The CodeGroups session is not connected.');
    }
  }

  async readFile(uri) {
    if (!this.online) {
      throw vscode.FileSystemError.Unavailable('The CodeGroups session is offline.');
    }
    this.requireSession();
    const relative = relativeOf(uri);
    const data = await this.session.request('read', { path: relative });
    const decoded = decodeRead(data);
    this.versions.set(relative, decoded.version);
    return new Uint8Array(decoded.bytes);
  }

  async writeFile(uri, content) {
    if (!this.online) {
      throw vscode.FileSystemError.Unavailable('The CodeGroups session is offline.');
    }
    this.requireSession();
    const relative = relativeOf(uri);
    await this.session.save(relative);
    this.emitter.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }

  async readDirectory(uri) {
    this.requireSession();
    const relative = relativeOf(uri);
    const data = await this.session.request('list', { path: relative });
    return (data.entries || []).map((entry) => [
      entry.name,
      entry.kind === 'directory' ? vscode.FileType.Directory : entry.kind === 'symlink' ? vscode.FileType.SymbolicLink : vscode.FileType.File
    ]);
  }

  async stat(uri) {
    this.requireSession();
    const relative = relativeOf(uri);
    const data = await this.session.request('stat', { path: relative });
    return {
      type: data.kind === 'directory' ? vscode.FileType.Directory : vscode.FileType.File,
      ctime: 0,
      mtime: data.mtime || 0,
      size: data.size || 0
    };
  }

  watch() {
    return new vscode.Disposable(() => {});
  }

  createDirectory() {
    throw vscode.FileSystemError.NoPermissions('Guests cannot create folders.');
  }

  delete() {
    throw vscode.FileSystemError.NoPermissions('Guests cannot delete files.');
  }

  rename() {
    throw vscode.FileSystemError.NoPermissions('Guests cannot rename files.');
  }

  dispose() {
    this.emitter.dispose();
  }
}

module.exports = { RemoteFileSystemProvider, relativeOf };
