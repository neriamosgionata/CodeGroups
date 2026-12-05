const crypto = require('node:crypto');
const { deriveKeys, encrypt, decrypt, hmac, randomHex, transcript, verifyHmac } = require('../../shared/crypto');

const E2E_VERSION = 1;

function randomEpoch() {
  return crypto.randomBytes(4).readUInt32BE(0);
}

class ChannelError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ChannelError';
  }
}

class Channel {
  constructor({ keys, role, room, guestId, sendEpoch, recvEpoch }) {
    this.sendKey = keys.sendKey;
    this.recvKey = keys.recvKey;
    this.role = role;
    this.room = room;
    this.guestId = guestId;
    this.sendEpoch = sendEpoch;
    this.recvEpoch = recvEpoch;
    this.sendSeq = 0;
    this.recvSeq = 0;
    this.sendDirection = role === 'host' ? 'h2g' : 'g2h';
    this.recvDirection = role === 'host' ? 'g2h' : 'h2g';
  }

  send(message) {
    const sequence = this.sendSeq;
    const aad = {
      v: E2E_VERSION,
      room: this.room,
      guest: this.guestId,
      dir: this.sendDirection,
      seq: sequence,
      epoch: this.sendEpoch
    };
    this.sendSeq += 1;
    return encrypt(this.sendKey, this.sendEpoch, sequence, aad, JSON.stringify(message)).toString('base64');
  }

  receive(payload) {
    const body = Buffer.from(String(payload), 'base64');
    const aad = {
      v: E2E_VERSION,
      room: this.room,
      guest: this.guestId,
      dir: this.recvDirection,
      seq: this.recvSeq,
      epoch: this.recvEpoch
    };
    const text = decrypt(this.recvKey, this.recvEpoch, this.recvSeq, aad, body);
    this.recvSeq += 1;
    try {
      return JSON.parse(text);
    } catch {
      throw new ChannelError('Channel message is not JSON.');
    }
  }
}

function guestHello({ contentSecret, room, guestId }) {
  const nonce = randomHex(16);
  const epoch = randomEpoch();
  const proof = hmac(contentSecret, 'codegroups/e2e/v1/guest', room, guestId, nonce, epoch);
  return {
    message: { hs: 'guest', v: E2E_VERSION, room, guestId, nonce, epoch, proof },
    nonce,
    epoch
  };
}

function hostAccept({ contentSecret, room, guestId, hello }) {
  if (!hello || hello.hs !== 'guest' || hello.v !== E2E_VERSION || hello.room !== room || hello.guestId !== guestId) {
    throw new ChannelError('Guest handshake is invalid.');
  }
  if (!verifyHmac(contentSecret, hello.proof, 'codegroups/e2e/v1/guest', room, guestId, hello.nonce, hello.epoch)) {
    throw new ChannelError('Guest handshake proof is invalid.');
  }
  const nonce = randomHex(16);
  const epoch = randomEpoch();
  const connId = transcript('codegroups/e2e/v1', room, guestId, hello.nonce, nonce);
  const keys = deriveKeys(contentSecret, connId, 'host');
  const channel = new Channel({ keys, role: 'host', room, guestId, sendEpoch: epoch, recvEpoch: hello.epoch });
  const proof = hmac(contentSecret, 'codegroups/e2e/v1/host', room, guestId, hello.nonce, nonce, epoch);
  return {
    reply: { hs: 'host', v: E2E_VERSION, room, guestId, nonce, epoch, proof },
    channel
  };
}

function encodeEnvelope(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

function decodeEnvelope(text) {
  try {
    return JSON.parse(Buffer.from(String(text), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function guestAccept({ contentSecret, room, guestId, hello, reply }) {
  if (!reply || reply.hs !== 'host' || reply.v !== E2E_VERSION || reply.room !== room || reply.guestId !== guestId) {
    throw new ChannelError('Host handshake is invalid.');
  }
  if (!verifyHmac(contentSecret, reply.proof, 'codegroups/e2e/v1/host', room, guestId, hello.nonce, reply.nonce, reply.epoch)) {
    throw new ChannelError('Host handshake proof is invalid.');
  }
  const connId = transcript('codegroups/e2e/v1', room, guestId, hello.nonce, reply.nonce);
  const keys = deriveKeys(contentSecret, connId, 'guest');
  return new Channel({ keys, role: 'guest', room, guestId, sendEpoch: hello.epoch, recvEpoch: reply.epoch });
}

module.exports = {
  Channel,
  ChannelError,
  E2E_VERSION,
  decodeEnvelope,
  encodeEnvelope,
  guestAccept,
  guestHello,
  hostAccept,
  randomEpoch
};
