const net = require('node:net');
const { EventEmitter } = require('node:events');
const { FrameDecoder, KIND_CONTROL, KIND_DATA, decodeJson, encode } = require('../../shared/framing');
const { PROTOCOL_VERSION, validateRelayMessage } = require('../../shared/protocol');
const { randomHex, relayProof } = require('../../shared/crypto');
const { parseRelayAddress } = require('../config');

class RelayClient extends EventEmitter {
  constructor({ relayUrl, relaySecret, room, role, maxQueued = 64 }) {
    super();
    this.address = parseRelayAddress(relayUrl);
    this.relaySecret = relaySecret;
    this.room = room;
    this.role = role;
    this.maxQueued = maxQueued;
    this.socket = null;
    this.decoder = new FrameDecoder();
    this.state = 'idle';
    this.queue = [];
    this.attempt = 0;
    this.intentional = false;
    this.reconnectTimer = null;
    this.readyId = null;
  }

  connect() {
    if (this.socket || this.state === 'connecting') {
      return;
    }
    this.intentional = false;
    this.state = 'connecting';
    this.emit('state', 'connecting');
    const socket = net.connect(this.address.port, this.address.host);
    this.socket = socket;
    this.decoder = new FrameDecoder();

    socket.on('connect', () => {
      this.state = 'authenticating';
      this.emit('state', 'authenticating');
    });
    socket.on('data', (chunk) => {
      let frames;
      try {
        frames = this.decoder.push(chunk);
      } catch (error) {
        this.emit('client-error', error);
        socket.destroy();
        return;
      }
      for (const frame of frames) {
        this.handleFrame(frame);
      }
    });
    socket.on('error', (error) => {
      if (!this.intentional) {
        this.emit('socket-error', error);
      }
    });
    socket.on('close', () => this.handleClose());
  }

  handleFrame(frame) {
    let message;
    try {
      message = decodeJson(frame);
    } catch (error) {
      this.emit('client-error', error);
      this.close();
      return;
    }
    if (message.t === 'challenge') {
      const clientNonce = randomHex(16);
      this.sendRaw({
        t: 'auth',
        v: PROTOCOL_VERSION,
        room: this.room,
        role: this.role,
        nonce: message.nonce,
        clientNonce,
        proof: relayProof(this.relaySecret, this.room, this.role, message.nonce, clientNonce)
      });
      return;
    }
    try {
      validateRelayMessage(message, { inbound: true });
    } catch (error) {
      this.emit('client-error', error);
      this.close();
      return;
    }
    if (message.t === 'ready') {
      this.readyId = message.id;
      this.state = 'connected';
      this.attempt = 0;
      this.emit('ready', message);
      this.flush();
      return;
    }
    if (message.t === 'data') {
      this.emit('data', message);
      return;
    }
    if (message.t === 'ping') {
      this.sendRaw({ t: 'pong' });
      return;
    }
    if (message.t === 'pong') {
      return;
    }
    if (message.t === 'rejoin') {
      this.emit('rejoin');
      return;
    }
    if (message.t === 'error') {
      const terminal = ['auth', 'ended', 'not-found', 'full', 'room-taken', 'protocol'].includes(message.code);
      if (terminal) {
        this.intentional = true;
      }
      this.emit('relay-error', message);
      if (terminal) {
        this.close();
      }
      return;
    }
    if (message.t === 'bye') {
      const terminal = message.code === 'host-ended';
      if (terminal) {
        this.intentional = true;
      }
      this.emit('bye', message);
      if (terminal) {
        this.close();
      }
      return;
    }
    this.emit(message.t, message);
  }

  sendRaw(message) {
    if (!this.socket || this.socket.destroyed) {
      return false;
    }
    const kind = message.t === 'data' ? KIND_DATA : KIND_CONTROL;
    try {
      this.socket.write(encode(kind, message));
      return true;
    } catch (error) {
      this.emit('client-error', error);
      return false;
    }
  }

  send(message) {
    if (this.state === 'connected') {
      return this.sendRaw(message);
    }
    if (this.queue.length >= this.maxQueued) {
      return false;
    }
    this.queue.push(message);
    return true;
  }

  sendData(payload, to) {
    const message = { t: 'data', payload };
    if (to) {
      message.to = to;
    }
    return this.send(message);
  }

  flush() {
    const pending = this.queue.splice(0);
    for (const message of pending) {
      this.sendRaw(message);
    }
  }

  handleClose() {
    this.socket = null;
    if (this.intentional) {
      this.state = 'closed';
      this.emit('state', 'closed');
      return;
    }
    this.state = 'offline';
    this.emit('state', 'offline');
    this.scheduleReconnect();
  }

  scheduleReconnect() {
    if (this.intentional || this.reconnectTimer) {
      return;
    }
    const base = Math.min(10_000, 1000 * 2 ** this.attempt);
    const delay = base + Math.floor(Math.random() * 250);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  close() {
    this.intentional = true;
    this.state = 'closed';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.emit('state', 'closed');
  }
}

module.exports = { RelayClient };
