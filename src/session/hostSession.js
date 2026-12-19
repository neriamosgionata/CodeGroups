const vscode = require('vscode');
const { decodeEnvelope, encodeEnvelope, hostAccept } = require('./channel');
const { DocumentAuthority } = require('../workspace/documentAuthority');
const hostFiles = require('../workspace/hostFiles');
const { readChunk } = require('../workspace/providerCore');
const { isInside } = require('../util/paths');
const { validateInner } = require('../../shared/protocol');
const { COLORS, createRoster } = require('./roster');
const { PresenceDecorations } = require('../presence/decorations');
const { createThrottle } = require('../util/throttle');
const { ActivityTracker, buildParticipants } = require('./activity');

class HostSession {
  constructor({ client, contentSecret, rootUri, displayName, onState, onActivity }) {
    this.client = client;
    this.contentSecret = contentSecret;
    this.rootUri = rootUri;
    this.displayName = displayName;
    this.onState = onState;
    this.onActivity = onActivity;
    this.room = client.room;
    this.activity = new ActivityTracker({ onChange: () => this.emitActivity() });
    this.guests = new Map();
    this.colorIndex = 1;
    this.follow = { active: false };
    this.subscriptions = [];
    this.followSubscriptions = [];
    this.readCache = new Map();
    this.presences = new Map();
    this.decorations = new PresenceDecorations();
    this.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => this.renderPresence()));
    this.authority = new DocumentAuthority({
      rootUri,
      onOp: ({ path, op }) => {
        this.readCache.delete(path);
        this.activity.mark('host', path);
        this.emitActivity();
        this.broadcast({ k: 'op', path, op, from: 'host' });
      }
    });
    this.bindClient();
    this.bindHostPresence();
    if (onState) {
      onState('hosting');
    }
    this.emitActivity();
  }

  bindClient() {
    this.client.on('ready', () => {
      this.guests.clear();
      if (this.onState) {
        this.onState('hosting');
      }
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
    this.presenceThrottle = createThrottle(() => this.broadcastHostPresence(), 50);
    const push = () => this.presenceThrottle.run();
    this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(push));
    this.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => {
      push();
      this.emitActivity();
    }));
  }

  broadcastHostPresence() {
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
      active: selection.active.line,
      activeCharacter: selection.active.character
    });
  }

  activePath() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return null;
    }
    return this.relativeOf(editor.document.uri);
  }

  emitActivity() {
    if (!this.onActivity) {
      return;
    }
    const presencePaths = new Map();
    for (const [id, presence] of this.presences) {
      presencePaths.set(id, presence.path);
    }
    const ownPath = this.activePath();
    if (ownPath) {
      presencePaths.set('host', ownPath);
    }
    this.onActivity(buildParticipants({
      roster: this.roster(),
      presencePaths,
      editing: this.activity.editing,
      selfId: 'host'
    }));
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
      color: COLORS[this.colorIndex++ % COLORS.length],
      ready: false
    });
  }

  onGuestLeft(message) {
    const guest = this.guests.get(message.id);
    if (guest?.ready) {
      vscode.window.showInformationMessage(`${guest.name || 'A guest'} left the session.`);
    }
    this.guests.delete(message.id);
    this.presences.delete(message.id);
    this.activity.forget(message.id);
    this.broadcastRoster();
    this.renderPresence();
    this.emitActivity();
  }

  renderPresence() {
    const roster = this.roster();
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.scheme !== 'file') {
        continue;
      }
      const relative = this.relativeOf(editor.document.uri);
      if (relative) {
        this.decorations.render(editor, relative, [...this.presences.values()], roster);
      }
    }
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
    const hello = decodeEnvelope(payload);
    if (!hello) {
      return;
    }
    let accepted;
    try {
      accepted = hostAccept({ contentSecret: this.contentSecret, room: this.room, guestId: guest.id, hello });
    } catch {
      return;
    }
    guest.channel = accepted.channel;
    this.client.sendData(encodeEnvelope(accepted.reply), guest.id);
  }

  handleInner(guest, inner) {
    try {
      validateInner(inner);
    } catch {
      return;
    }
    switch (inner.k) {
      case 'hello': {
        const wasReady = guest.ready;
        guest.name = String(inner.name || 'guest').slice(0, 64);
        guest.ready = true;
        this.broadcastRoster();
        if (!wasReady) {
          vscode.window.showInformationMessage(`${guest.name} joined the session.`);
        }
        this.broadcastHostPresence();
        this.emitActivity();
        const open = Array.isArray(inner.open) ? inner.open.slice(0, 32) : [];
        for (const path of open) {
          if (typeof path !== 'string') {
            continue;
          }
          this.authority.snapshot(path).then((state) => {
            this.send(guest.id, { k: 'snapshot', path, text: state.text, version: state.version });
          }).catch(() => {});
        }
        return;
      }
      case 'op':
        this.handleOp(guest, inner);
        return;
      case 'presence':
        this.presences.set(guest.id, {
          from: guest.id,
          path: inner.path,
          anchor: inner.anchor,
          active: inner.active,
          activeCharacter: inner.activeCharacter || 0
        });
        this.broadcast({
          k: 'presence',
          from: guest.id,
          path: inner.path,
          anchor: inner.anchor,
          active: inner.active,
          activeCharacter: inner.activeCharacter || 0
        });
        this.renderPresence();
        this.emitActivity();
        return;
      case 'save':
        this.handleSave(guest, inner);
        return;
      case 'request':
        this.handleRequest(guest, inner);
        return;
      case 'resync':
        this.authority.snapshot(inner.path).then((state) => {
          this.send(guest.id, { k: 'snapshot', path: inner.path, text: state.text, version: state.version });
        }).catch(() => {});
        return;
      default:
        return;
    }
  }

  async handleOp(guest, inner) {
    try {
      const result = await this.authority.apply(inner.path, inner.op);
      this.readCache.delete(inner.path);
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
        this.activity.mark(guest.id, inner.path);
        this.emitActivity();
        for (const other of this.guests.values()) {
          if (other.id !== guest.id && other.channel) {
            this.send(other.id, {
              k: 'op',
              path: inner.path,
              op: { ...result.op, baseVersion: result.version - 1 },
              from: guest.id
            });
          }
        }
      }
    } catch (error) {
      this.send(guest.id, { k: 'error', path: inner.path, message: error.message });
    }
  }

  async handleSave(guest, inner) {
    try {
      const saved = await this.authority.save(inner.path);
      if (!saved) {
        throw new Error('The host could not save the file.');
      }
      this.send(guest.id, { k: 'saved', id: inner.id, path: inner.path });
    } catch (error) {
      this.send(guest.id, { k: 'saved', id: inner.id, path: inner.path, error: error.message });
    }
  }

  async handleRequest(guest, inner) {
    try {
      let data;
      if (inner.op === 'read') {
        let cached = this.readCache.get(inner.path);
        if (!cached || Date.now() - cached.at > 30_000) {
          const read = await this.authority.read(inner.path);
          cached = { bytes: read.bytes, version: read.version, at: Date.now() };
          if (this.readCache.size >= 16) {
            this.readCache.delete(this.readCache.keys().next().value);
          }
          this.readCache.set(inner.path, cached);
        }
        data = { ...readChunk(cached.bytes, inner.offset), version: cached.version, size: cached.bytes.length };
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

  publishFollow(editor, selection = editor.selection) {
    const path = this.relativeOf(editor.document.uri);
    if (!path) {
      return;
    }
    this.broadcast({
      k: 'follow',
      active: true,
      path,
      selection: { anchor: selection.anchor.line, active: selection.active.line }
    });
  }

  async toggleFollow() {
    this.follow.active = !this.follow.active;
    if (this.follow.active) {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        this.follow.active = false;
        throw new Error('Open a file before starting force-follow.');
      }
      this.publishFollow(editor);
      this.followSubscriptions.push(vscode.window.onDidChangeTextEditorSelection((event) => {
        if (this.follow.active) {
          this.publishFollow(event.textEditor, event.selections[0]);
        }
      }));
      this.followSubscriptions.push(vscode.window.onDidChangeActiveTextEditor((editorAfter) => {
        if (this.follow.active && editorAfter) {
          this.publishFollow(editorAfter);
        }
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
    this.activity.clear();
    this.readCache.clear();
    this.presences.clear();
    this.decorations.dispose();
    this.presenceThrottle?.cancel();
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
