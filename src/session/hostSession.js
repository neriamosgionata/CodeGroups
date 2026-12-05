const vscode = require('vscode');
const { guestHello, hostAccept } = require('./channel');
const { DocumentAuthority } = require('../workspace/documentAuthority');
const hostFiles = require('../workspace/hostFiles');
const { readPayload } = require('../workspace/providerCore');
const { randomHex } = require('../../shared/crypto');
const { isInside } = require('../util/paths');
const { COLORS, createRoster } = require('./roster');

class HostSession {
  constructor({ client, contentSecret, rootUri, displayName, onState }) {
    this.client = client;
    this.contentSecret = contentSecret;
    this.rootUri = rootUri;
    this.displayName = displayName;
    this.onState = onState;
    this.room = client.room;
    this.guests = new Map();
    this.follow = { active: false, path: null, selection: null };
    this.subscriptions = [];
    this.followSubscriptions = [];
    this.authority = new DocumentAuthority({
      rootUri,
      onOp: ({ path, op }) => this.broadcast({ k: 'op', path, op })
    });
    this.bindClient();
    this.bindHostPresence();
    if (onState) {
      onState('hosting');
    }
  }

  bindClient() {
    this.client.on('ready', () => {
      this.guests.clear();
    });
    this.client.on('guest-joined', (message) => this.onGuestJoined(message));
    this.client.on('guest-left', (message) => this.onGuestLeft(message));
    this.client.on('data', (message) => this.onData(message));
    this.client.on('relay-error', (message) => this.onRelayError(message));
    this.client.on('bye', () => this.end());
    this.client.on('state', (state) => {
      if (state === 'offline' && this.onState) {
        this.onState('offline');
      }
    });
  }

  bindHostPresence() {
    const push = () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const relative = this.relativeOf(editor.document.uri);
      if (!relative) {
        return;
      }
      const selection = editor.selection;
      this.broadcast({
        k: 'presence',
        from: 'host',
        path: relative,
        anchor: selection.anchor.line,
        active: selection.active.line
      });
    };
    this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(push));
    this.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(push));
  }

  relativeOf(uri) {
    if (uri.scheme !== 'file') {
      return null;
    }
    const root = this.rootUri.fsPath;
    if (!isInside(root, uri.fsPath)) {
      return null;
    }
    return uri.fsPath.slice(root.length).replace(/^[/\\]/, '').split(/[/\\]/).join('/');
  }

  roster() {
    return createRoster(this.displayName, [...this.guests.values()].filter((guest) => guest.ready));
  }

  onGuestJoined(message) {
    this.guests.set(message.id, {
      id: message.id,
      channel: null,
      name: null,
      color: COLORS[this.guests.size % COLORS.length],
      ready: false
    });
  }

  onGuestLeft(message) {
    this.guests.delete(message.id);
    this.broadcastRoster();
  }

  onRelayError(message) {
    if (this.onState && (message.code === 'ended' || message.code === 'auth')) {
      this.onState('idle');
    }
  }

  send(guestId, inner) {
    const guest = this.guests.get(guestId);
    if (!guest || !guest.channel) {
      return false;
    }
    return this.client.sendData(guest.channel.send(inner), guestId);
  }

  broadcast(inner) {
    for (const guest of this.guests.values()) {
      if (guest.channel) {
        this.client.sendData(guest.channel.send(inner), guest.id);
      }
    }
  }

  broadcastRoster() {
    this.broadcast({ k: 'roster', participants: this.roster() });
  }

  onData(message) {
    const guest = this.guests.get(message.from);
    if (!guest) {
      return;
    }
    if (!guest.channel) {
      this.acceptHandshake(guest, message.payload);
      return;
    }
    let inner;
    try {
      inner = guest.channel.receive(message.payload);
    } catch {
      return;
    }
    this.handleInner(guest, inner);
  }

  acceptHandshake(guest, payload) {
    let hello;
    try {
      hello = JSON.parse(Buffer.from(String(payload), 'base64').toString('utf8'));
    } catch {
      return;
    }
    let accepted;
    try {
      accepted = hostAccept({ contentSecret: this.contentSecret, room: this.room, guestId: guest.id, hello });
    } catch {
      return;
    }
    guest.channel = accepted.channel;
    this.client.sendData(Buffer.from(JSON.stringify(accepted.reply), 'utf8').toString('base64'), guest.id);
  }

  handleInner(guest, inner) {
    switch (inner.k) {
      case 'hello':
        guest.name = String(inner.name || 'guest').slice(0, 64);
        guest.ready = true;
        this.send(guest.id, { k: 'hello', name: this.displayName, id: 'host' });
        this.broadcastRoster();
        for (const path of Array.isArray(inner.open) ? inner.open : []) {
          this.authority.snapshot(path).then((state) => {
            this.send(guest.id, { k: 'snapshot', path, text: state.text, version: state.version });
          }).catch(() => {});
        }
        return;
      case 'op':
        this.handleOp(guest, inner);
        return;
      case 'presence':
        this.broadcast({ k: 'presence', from: guest.id, path: inner.path, anchor: inner.anchor, active: inner.active });
        return;
      case 'save':
        this.handleSave(guest, inner);
        return;
      case 'request':
        this.handleRequest(guest, inner);
        return;
      default:
        return;
    }
  }

  async handleOp(guest, inner) {
    try {
      const result = await this.authority.apply(inner.path, inner.op);
      if (result.error) {
        this.send(guest.id, { k: 'error', path: inner.path, message: 'This file is not writable by guests.' });
        return;
      }
      if (result.snapshot) {
        this.send(guest.id, { k: 'snapshot', path: inner.path, text: result.snapshot.text, version: result.snapshot.version });
        return;
      }
      if (result.op) {
        const transformed = result.op.start !== inner.op.start
          || result.op.end !== inner.op.end
          || result.op.text !== inner.op.text;
        if (transformed) {
          const state = await this.authority.snapshot(inner.path);
          this.send(guest.id, { k: 'snapshot', path: inner.path, text: state.text, version: state.version });
        } else {
          this.send(guest.id, { k: 'ack', path: inner.path, opId: inner.op.opId, version: result.ack });
        }
        for (const other of this.guests.values()) {
          if (other.id !== guest.id && other.channel) {
            this.send(other.id, { k: 'op', path: inner.path, op: result.op });
          }
        }
      }
    } catch (error) {
      this.send(guest.id, { k: 'error', path: inner.path, message: error.message });
    }
  }

  async handleSave(guest, inner) {
    try {
      await this.authority.save(inner.path);
      this.send(guest.id, { k: 'saved', id: inner.id });
      this.broadcast({ k: 'saved', path: inner.path, id: inner.id });
    } catch (error) {
      this.send(guest.id, { k: 'error', id: inner.id, message: error.message });
    }
  }

  async handleRequest(guest, inner) {
    try {
      let data;
      if (inner.op === 'read') {
        const read = await this.authority.read(inner.path);
        data = readPayload(read.bytes, read.version);
      } else if (inner.op === 'list') {
        data = { entries: await hostFiles.list(this.rootUri, inner.path || '.') };
      } else if (inner.op === 'stat') {
        data = await hostFiles.stat(this.rootUri, inner.path);
      } else {
        throw new Error('Unknown request.');
      }
      this.send(guest.id, { k: 'response', id: inner.id, ok: true, data });
    } catch (error) {
      this.send(guest.id, { k: 'response', id: inner.id, ok: false, error: error.message });
    }
  }

  async toggleFollow() {
    this.follow.active = !this.follow.active;
    if (this.follow.active) {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        this.follow.active = false;
        throw new Error('Open a file before starting force-follow.');
      }
      const path = this.relativeOf(editor.document.uri);
      this.follow.path = path;
      this.follow.selection = { anchor: editor.selection.anchor.line, active: editor.selection.active.line };
      this.broadcast({ k: 'follow', active: true, path, selection: this.follow.selection });
      this.followSubscriptions.push(vscode.window.onDidChangeTextEditorSelection((event) => {
        if (!this.follow.active) {
          return;
        }
        const nextPath = this.relativeOf(event.textEditor.document.uri);
        if (!nextPath) {
          return;
        }
        this.follow.path = nextPath;
        this.follow.selection = { anchor: event.selections[0].anchor.line, active: event.selections[0].active.line };
        this.broadcast({ k: 'follow', active: true, path: nextPath, selection: this.follow.selection });
      }));
      this.followSubscriptions.push(vscode.window.onDidChangeActiveTextEditor((editorAfter) => {
        if (!this.follow.active || !editorAfter) {
          return;
        }
        const nextPath = this.relativeOf(editorAfter.document.uri);
        if (!nextPath) {
          return;
        }
        this.follow.path = nextPath;
        this.follow.selection = { anchor: editorAfter.selection.anchor.line, active: editorAfter.selection.active.line };
        this.broadcast({ k: 'follow', active: true, path: nextPath, selection: this.follow.selection });
      }));
    } else {
      for (const subscription of this.followSubscriptions.splice(0)) {
        subscription.dispose();
      }
      this.broadcast({ k: 'follow', active: false });
    }
    return this.follow.active;
  }

  end() {
    for (const subscription of this.followSubscriptions.splice(0)) {
      subscription.dispose();
    }
    for (const subscription of this.subscriptions.splice(0)) {
      subscription.dispose();
    }
    this.authority.dispose();
    this.client.close();
    if (this.onState) {
      this.onState('idle');
    }
  }
}

module.exports = { HostSession };
