const vscode = require('vscode');
const { read, requireRelay } = require('../config');
const { RelayClient } = require('../net/client');
const { HostSession } = require('./hostSession');
const { GuestSession } = require('./guestSession');
const { createInvite, newContentSecret, newRoomId, parseInvite } = require('./invite');
const { copyInvite: copyInviteToClipboard } = require('../ui/invites');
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
    this.detail = null;
    this.role = null;
    this.room = null;
    this.inviteText = null;
    this.followActive = false;
    this.participants = [];
    this.connectTimeoutMs = 15_000;
    this.listeners = new Set();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  notify() {
    for (const listener of [...this.listeners]) {
      listener(this);
    }
  }

  setState(state, detail) {
    this.state = state;
    this.detail = detail;
    if (this.status) {
      this.status.set(state, detail);
    }
    this.notify();
  }

  viewState() {
    return {
      state: this.state,
      active: this.state !== 'idle',
      role: this.role,
      room: this.room,
      invite: this.inviteText,
      followActive: this.followActive,
      participants: this.participants
    };
  }

  async copyInvite() {
    if (!this.inviteText) {
      throw new Error('There is no session invite to copy in this window.');
    }
    await copyInviteToClipboard(this.inviteText);
  }

  localRoot() {
    const folder = (vscode.workspace.workspaceFolders || []).find((entry) => entry.uri.scheme === 'file');
    if (!folder) {
      throw new Error('Open a local folder before starting a session.');
    }
    return folder.uri;
  }

  async start() {
    if (this.client || this.host || this.guest) {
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
    this.role = 'host';
    this.room = room;
    this.inviteText = invite;
    this.followActive = false;
    this.participants = [];
    this.setState('joining', 'Connecting to the relay');
    try {
      this.client.connect();
      await ready;
    } catch (error) {
      this.client.close();
      this.client = null;
      this.role = null;
      this.room = null;
      this.inviteText = null;
      this.followActive = false;
      this.participants = [];
      this.setState('idle');
      throw error;
    }
    this.host = new HostSession({
      client: this.client,
      contentSecret,
      rootUri,
      displayName: config.displayName,
      onState: (state) => this.setState(state, state === 'hosting' ? `Room ${room}` : undefined),
      onActivity: (participants) => {
        this.participants = participants;
        this.notify();
      }
    });
    this.setState('hosting', `Room ${room}`);
    await copyInviteToClipboard(invite);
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
    this.role = 'guest';
    this.room = room;
    this.inviteText = inviteText;
    this.followActive = false;
    this.participants = [];
    this.guest = new GuestSession({
      client: this.client,
      invite,
      displayName: config.displayName,
      provider: this.provider,
      onState: (state) => this.setState(state),
      onActivity: (participants) => {
        this.participants = participants;
        this.notify();
      }
    });
    if (this.provider) {
      this.provider.attachSession(this.guest);
    }
    this.setState('joining', `Joining ${room}`);
    this.client.connect();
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
    this.role = null;
    this.room = null;
    this.inviteText = null;
    this.followActive = false;
    this.participants = [];
    this.setState('idle');
  }

  async toggleFollow() {
    if (!this.host) {
      throw new Error('Only the host can force-follow.');
    }
    const active = await this.host.toggleFollow();
    this.followActive = Boolean(active);
    this.notify();
    return active;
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
