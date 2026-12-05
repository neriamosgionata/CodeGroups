const { decodeEnvelope, encodeEnvelope, guestAccept, guestHello } = require('./channel');
const { RemoteDocuments } = require('../workspace/remoteDocuments');
const { PresenceDecorations } = require('../presence/decorations');
const { FollowController } = require('../presence/follow');
const { pathFor, uriFor } = require('../workspace/providerCore');
const { createThrottle } = require('../util/throttle');
const { validateInner } = require('../../shared/protocol');
const vscode = require('vscode');

class GuestSession {
  constructor({ client, invite, displayName, provider, onState, onRoster }) {
    this.client = client;
    this.invite = invite;
    this.displayName = displayName;
    this.provider = provider;
    this.onState = onState;
    this.onRoster = onRoster;
    this.room = invite.room;
    this.channel = null;
    this.hello = null;
    this.requests = new Map();
    this.saves = new Map();
    this.requestCounter = 0;
    this.roster = [];
    this.presences = [];
    this.follow = new FollowController({
      resolveUri: (relative) => vscode.Uri.from(uriFor(this.room, relative)),
      onNotice: (message) => vscode.window.showInformationMessage(message)
    });
    this.decorations = new PresenceDecorations();
    this.remoteDocuments = new RemoteDocuments({ send: (inner) => this.send(inner) });
    this.pendingPresence = null;
    this.presenceThrottle = createThrottle(() => {
      if (this.pendingPresence) {
        this.send(this.pendingPresence);
      }
    }, 50);
    this.bind();
    if (onState) {
      onState('joining');
    }
  }

  bind() {
    this.client.on('ready', () => this.beginHandshake());
    this.client.on('rejoin', () => this.beginHandshake());
    this.client.on('data', (message) => this.onData(message));
    this.client.on('state', (state) => {
      if (state === 'offline') {
        this.markOffline();
      }
    });
    this.client.on('bye', (message) => {
      if (message.code === 'host-ended' || message.code === 'host-lost') {
        this.markOffline();
      }
    });
    this.client.on('relay-error', () => this.markOffline());

    this.subscriptions = [];
    this.subscriptions.push(vscode.workspace.onDidOpenTextDocument((document) => {
      if (document.uri.scheme !== 'codegroups') {
        return;
      }
      const relative = pathFor(document.uri);
      this.remoteDocuments.attach(document, this.provider?.getVersion(pathFor(document.uri)) || 0);
    }));
    this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor.document.uri.scheme !== 'codegroups') {
        return;
      }
      this.pendingPresence = {
        k: 'presence',
        path: pathFor(event.textEditor.document.uri),
        anchor: event.selections[0].anchor.line,
        active: event.selections[0].active.line,
        activeCharacter: event.selections[0].active.character
      };
      this.presenceThrottle.run();
    }));
    this.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => this.renderPresence()));
  }

  rejectPending(map) {
    for (const entry of map.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('The session reconnected.'));
    }
    map.clear();
  }

  markOffline() {
    this.provider?.setOnline(false);
    this.remoteDocuments.setOnline(false);
    if (this.onState) {
      this.onState('offline');
    }
  }

  beginHandshake() {
    this.channel = null;
    this.hello = null;
    this.rejectPending(this.requests);
    this.rejectPending(this.saves);
    const hello = guestHello({ contentSecret: this.invite.contentSecret, room: this.room, guestId: this.client.readyId });
    this.hello = hello;
    this.client.sendData(encodeEnvelope(hello.message));
  }

  onData(message) {
    if (!this.channel) {
      let reply;
      try {
        reply = decodeEnvelope(message.payload);
        if (!reply) {
          return;
        }
        this.channel = guestAccept({
          contentSecret: this.invite.contentSecret,
          room: this.room,
          guestId: this.client.readyId,
          hello: this.hello.message,
          reply
        });
      } catch {
        return;
      }
      this.provider?.setOnline(true);
      this.remoteDocuments.setOnline(true);
      if (this.onState) {
        this.onState('connected');
      }
      this.send({
        k: 'hello',
        name: this.displayName,
        open: this.remoteDocuments.openEntries().map((entry) => entry.path)
      });
      return;
    }
    let inner;
    try {
      inner = this.channel.receive(message.payload);
    } catch {
      return;
    }
    this.handleInner(inner);
  }

  send(inner) {
    if (!this.channel) {
      return false;
    }
    return this.client.sendData(this.channel.send(inner));
  }

  handleInner(inner) {
    try {
      validateInner(inner);
    } catch {
      return;
    }
    switch (inner.k) {
      case 'hello':
        return;
      case 'roster':
        this.roster = inner.participants || [];
        if (this.onRoster) {
          this.onRoster(this.roster);
        }
        this.renderPresence();
        return;
      case 'op':
        this.remoteDocuments.onRemoteOp(inner.path, inner.op);
        return;
      case 'ack':
        return;
      case 'snapshot':
        this.remoteDocuments.onSnapshot(inner.path, inner.text, inner.version);
        return;
      case 'presence':
        this.presences = this.presences.filter((presence) => presence.from !== inner.from);
        this.presences.push({ from: inner.from, path: inner.path, anchor: inner.anchor, active: inner.active });
        this.renderPresence();
        return;
      case 'follow':
        this.follow.apply(inner);
        return;
      case 'saved':
        if (inner.id !== undefined) {
          this.resolveSave(inner.id, inner.error || null);
        }
        return;
      case 'response':
        this.resolveRequest(inner);
        return;
      case 'error':
        if (inner.id !== undefined) {
          this.resolveRequest(inner);
        } else if (inner.path) {
          this.send({ k: 'resync', path: inner.path });
        }
        return;
      default:
        return;
    }
  }

  renderPresence() {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.scheme !== 'codegroups') {
        continue;
      }
      this.decorations.render(editor, pathFor(editor.document.uri), this.presences, this.roster);
    }
  }

  pending(map, prefix, build, timeoutMessage) {
    if (!this.channel) {
      return Promise.reject(new Error('The session is not connected.'));
    }
    this.requestCounter += 1;
    const id = `${prefix}${this.requestCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        map.delete(id);
        reject(new Error(timeoutMessage));
      }, 15_000);
      map.set(id, { resolve, reject, timer });
      if (!this.send(build(id))) {
        clearTimeout(timer);
        map.delete(id);
        reject(new Error('The session is not connected.'));
      }
    });
  }

  request(op, args = {}) {
    return this.pending(this.requests, 'r', (id) => ({ k: 'request', id, op, ...args }), 'The host did not answer.');
  }

  resolveRequest(message) {
    const entry = this.requests.get(message.id);
    if (!entry) {
      return;
    }
    clearTimeout(entry.timer);
    this.requests.delete(message.id);
    if (message.ok === false || message.k === 'error') {
      entry.reject(new Error(message.error || message.message || 'The host refused the request.'));
    } else {
      entry.resolve(message.data);
    }
  }

  save(path) {
    return this.pending(this.saves, 's', (id) => ({ k: 'save', path, id }), 'The host did not confirm the save.');
  }

  resolveSave(id, error) {
    const entry = this.saves.get(id);
    if (!entry) {
      return;
    }
    clearTimeout(entry.timer);
    this.saves.delete(id);
    if (error) {
      entry.reject(error);
    } else {
      entry.resolve();
    }
  }

  end() {
    this.rejectPending(this.requests);
    this.rejectPending(this.saves);
    this.presenceThrottle.cancel();
    this.follow.dispose();
    this.decorations.dispose();
    this.remoteDocuments.dispose();
    for (const subscription of this.subscriptions.splice(0)) {
      subscription.dispose();
    }
    this.client.close();
    if (this.onState) {
      this.onState('idle');
    }
  }
}

module.exports = { GuestSession };
