const vscode = require('vscode');
const { pathFor } = require('./providerCore');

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

  async requestRead(relative, offset) {
    const data = await this.session.request('read', { path: relative, offset });
    if (!data || typeof data.data !== 'string' || !Number.isInteger(data.version)) {
      throw new Error('The host returned an invalid read response.');
    }
    return {
      bytes: Buffer.from(data.data, 'base64'),
      next: data.next === undefined ? null : data.next,
      version: data.version,
      size: Number.isInteger(data.size) ? data.size : null
    };
  }

  async readFile(uri) {
    if (!this.online) {
      throw vscode.FileSystemError.Unavailable('The CodeGroups session is offline.');
    }
    this.requireSession();
    const relative = relativeOf(uri);
    const first = await this.requestRead(relative, 0);
    const chunks = [first.bytes];
    if (first.next !== null) {
      if (!Number.isInteger(first.next) || first.next <= 0 || (first.size !== null && first.next > first.size)) {
        throw new Error('The host read response did not advance.');
      }
      if (first.size !== null && first.size > first.next) {
        const offsets = [];
        for (let offset = first.next; offset < first.size; offset += first.next) {
          offsets.push(offset);
        }
        for (let index = 0; index < offsets.length; index += 4) {
          const batch = await Promise.all(
            offsets.slice(index, index + 4).map((offset) => this.requestRead(relative, offset))
          );
          for (const part of batch) {
            if (part.version !== first.version) {
              throw new Error('The host version changed during the read.');
            }
            chunks.push(part.bytes);
          }
        }
      } else {
        let next = first.next;
        while (next !== null) {
          const part = await this.requestRead(relative, next);
          if (part.version !== first.version) {
            throw new Error('The host version changed during the read.');
          }
          chunks.push(part.bytes);
          if (part.next === null) {
            break;
          }
          if (!Number.isInteger(part.next) || part.next <= next) {
            throw new Error('The host read response did not advance.');
          }
          next = part.next;
        }
      }
    }
    const bytes = Buffer.concat(chunks);
    this.versions.set(relative, first.version);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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

module.exports = { RemoteFileSystemProvider };
