const { guestAccept, guestHello } = require('./channel');
const { RemoteDocuments } = require('../workspace/remoteDocuments');
const { PresenceDecorations } = require('../presence/decorations');
const { FollowController } = require('../presence/follow');
const { pathFor } = require('../workspace/providerCore');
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
      resolveUri: (relative) => vscode.Uri.parse(`codegroups://${this.room}/${relative}`),
      onNotice: (message) => vscode.window.showInformationMessage(message)
    });
    this.decorations = new PresenceDecorations();
    this.remoteDocuments = new RemoteDocuments({ send: (inner) => this.send(inner) });
    this.bind();
    if (onState) {
      onState('joining');
    }
  }

  bind() {
    this.client.on('ready', () => this.beginHandshake());
    this.client.on('data', (message) => this.onData(message));
    this.client.on('state', (state) => {
      if (state === 'offline') {
        this.provider.setOnline(false);
        this.remoteDocuments.setOnline(false);
        if (this.onState) {
          this.onState('offline');
        }
      }
    });
    this.client.on('bye', (message) => {
      if (message.code === 'host-ended' || message.code === 'host-lost') {
        this.provider.setOnline(false);
        this.remoteDocuments.setOnline(false);
        if (this.onState) {
          this.onState('offline');
        }
      }
    });
    this.client.on('relay-error', () => {
      this.provider.setOnline(false);
      this.remoteDocuments.setOnline(false);
      if (this.onState) {
        this.onState('offline');
      }
    });

    this.subscriptions = [];
    this.subscriptions.push(vscode.workspace.onDidOpenTextDocument((document) => {
      if (document.uri.scheme !== 'codegroups') {
        return;
      }
      const relative = pathFor(document.uri);
      this.remoteDocuments.attach(document, this.provider.getVersion(relative));
    }));
    this.subscriptions.push(vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor.document.uri.scheme !== 'codegroups') {
        return;
      }
      this.send({
        k: 'presence',
        path: pathFor(event.textEditor.document.uri),
        anchor: event.selections[0].anchor.line,
        active: event.selections[0].active.line
      });
    }));
    this.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => this.renderPresence()));
  }

  beginHandshake() {
    this.channel = null;
    this.hello = null;
    for (const pending of this.requests.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('The session reconnected.'));
    }
    this.requests.clear();
    for (const pending of this.saves.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('The session reconnected.'));
    }
    this.saves.clear();
    const hello = guestHello({ contentSecret: this.invite.contentSecret, room: this.room, guestId: this.client.readyId });
    this.hello = hello;
    this.client.sendData(Buffer.from(JSON.stringify(hello.message), 'utf8').toString('base64'));
  }

  onData(message) {
    if (!this.channel) {
      let reply;
      try {
        reply = JSON.parse(Buffer.from(String(message.payload), 'base64').toString('utf8'));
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
      this.provider.setOnline(true);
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
        this.remoteDocuments.onAck(inner.path, inner.opId, inner.version);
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
        this.resolveSave(inner.id, null);
        return;
      case 'response':
        this.resolveRequest(inner);
        return;
      case 'error':
        if (inner.id !== undefined) {
          this.resolveRequest(inner);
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

  request(op, args = {}) {
    if (!this.channel) {
      return Promise.reject(new Error('The session is not connected.'));
    }
    this.requestCounter += 1;
    const id = `r${this.requestCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.requests.delete(id);
        reject(new Error('The host did not answer.'));
      }, 15_000);
      this.requests.set(id, { resolve, reject, timer });
      if (!this.send({ k: 'request', id, op, ...args })) {
        clearTimeout(timer);
        this.requests.delete(id);
        reject(new Error('The session is not connected.'));
      }
    });
  }

  resolveRequest(message) {
    const pending = this.requests.get(message.id);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.requests.delete(message.id);
    if (message.ok === false || message.k === 'error') {
      pending.reject(new Error(message.error || message.message || 'The host refused the request.'));
    } else {
      pending.resolve(message.data);
    }
  }

  save(path) {
    if (!this.channel) {
      return Promise.reject(new Error('The session is not connected.'));
    }
    this.requestCounter += 1;
    const id = `s${this.requestCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.saves.delete(id);
        reject(new Error('The host did not confirm the save.'));
      }, 15_000);
      this.saves.set(id, { resolve, reject, timer });
      if (!this.send({ k: 'save', path, id })) {
        clearTimeout(timer);
        this.saves.delete(id);
        reject(new Error('The session is not connected.'));
      }
    });
  }

  resolveSave(id, error) {
    const pending = this.saves.get(id);
    if (!pending) {
      return;
    }
    clearTimeout(pending.timer);
    this.saves.delete(id);
    if (error) {
      pending.reject(error);
    } else {
      pending.resolve();
    }
  }

  end() {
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
