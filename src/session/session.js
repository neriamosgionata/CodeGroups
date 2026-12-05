const vscode = require('vscode');
const { read, requireRelay } = require('../config');
const { RelayClient } = require('../net/client');
const { HostSession } = require('./hostSession');
const { GuestSession } = require('./guestSession');
const { createInvite, newContentSecret, newRoomId, parseInvite } = require('./invite');
const { copyInvite } = require('../ui/invites');
const { openRemoteWindow, parkInvite, readParkedInvite } = require('../workspace/openWindow');

class Session {
  constructor(context) {
    this.context = context;
    this.status = null;
    this.provider = null;
    this.client = null;
    this.host = null;
    this.guest = null;
    this.state = 'idle';
    this.connectTimeoutMs = 15_000;
  }

  setState(state, detail) {
    this.state = state;
    if (this.status) {
      this.status.set(state, detail);
    }
  }

  localRoot() {
    const folder = (vscode.workspace.workspaceFolders || []).find((entry) => entry.uri.scheme === 'file');
    if (!folder) {
      throw new Error('Open a local folder before starting a session.');
    }
    return folder.uri;
  }

  async start() {
    if (this.client || this.host) {
      await this.leave();
    }
    const config = requireRelay(read());
    const rootUri = this.localRoot();
    const room = newRoomId();
    const contentSecret = newContentSecret();
    const invite = createInvite({
      relay: config.relayUrl,
      room,
      relaySecret: config.relaySecret,
      contentSecret
    });
    this.client = new RelayClient({
      relayUrl: config.relayUrl,
      relaySecret: config.relaySecret,
      room,
      role: 'host'
    });
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The relay did not answer.')), this.connectTimeoutMs);
      this.client.once('ready', () => {
        clearTimeout(timer);
        resolve();
      });
      this.client.once('relay-error', (message) => {
        clearTimeout(timer);
        reject(new Error(message.message || 'The relay refused the session.'));
      });
    });
    this.client.connect();
    this.setState('joining', 'Connecting to the relay');
    try {
      await ready;
    } catch (error) {
      this.client.close();
      this.client = null;
      this.setState('idle');
      throw error;
    }
    this.host = new HostSession({
      client: this.client,
      contentSecret,
      rootUri,
      displayName: config.displayName,
      onState: (state) => this.setState(state)
    });
    this.setState('hosting', `Room ${room}`);
    await copyInvite(invite);
  }

  async join(inviteText) {
    const invite = parseInvite(inviteText);
    await parkInvite(this.context, inviteText, invite.room);
    await openRemoteWindow(invite.room);
  }

  async startGuestFromWindow() {
    const folder = (vscode.workspace.workspaceFolders || []).find((entry) => entry.uri.scheme === 'codegroups');
    if (!folder) {
      return;
    }
    const room = folder.uri.authority;
    const inviteText = readParkedInvite(this.context, room);
    if (!inviteText) {
      throw new Error('This window has no saved invite for the session.');
    }
    const invite = parseInvite(inviteText);
    const config = read();
    this.client = new RelayClient({
      relayUrl: invite.relay,
      relaySecret: invite.relaySecret,
      room,
      role: 'guest'
    });
    this.guest = new GuestSession({
      client: this.client,
      invite,
      displayName: config.displayName,
      provider: this.provider,
      onState: (state) => this.setState(state)
    });
    if (this.provider) {
      this.provider.attachSession(this.guest);
    }
    this.client.connect();
    this.setState('joining', `Joining ${room}`);
  }

  async leave() {
    if (this.host) {
      this.host.end();
      this.host = null;
    }
    if (this.guest) {
      this.guest.end();
      this.guest = null;
    }
    if (this.client) {
      this.client.close();
      this.client = null;
    }
    if (this.provider) {
      this.provider.detachSession();
    }
    this.setState('idle');
  }

  async toggleFollow() {
    if (!this.host) {
      throw new Error('Only the host can force-follow.');
    }
    return this.host.toggleFollow();
  }

  dispose() {
    try {
      if (this.host) {
        this.host.end();
      }
      if (this.guest) {
        this.guest.end();
      }
      if (this.client) {
        this.client.close();
      }
    } catch {
      // Teardown continues even if a socket is already gone.
    }
  }
}

module.exports = { Session };
