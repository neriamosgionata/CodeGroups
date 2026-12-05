const { isBase64, isRoom } = require('../../shared/protocol');
const { randomHex, randomSecret, SECRET_BYTES } = require('../../shared/crypto');

const PREFIX = 'codegroups://join/';
const INVITE_VERSION = 1;

class InviteError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InviteError';
  }
}

function newRoomId() {
  return randomHex(16);
}

function createInvite({ relay, room, relaySecret, contentSecret }) {
  if (!relay || typeof relay !== 'string') {
    throw new InviteError('Relay address is required.');
  }
  if (!isRoom(room)) {
    throw new InviteError('Room id is invalid.');
  }
  for (const [name, secret] of [['relay secret', relaySecret], ['content secret', contentSecret]]) {
    if (!isBase64(secret) || Buffer.from(secret, 'base64').length !== SECRET_BYTES) {
      throw new InviteError(`${name} must be 32 base64-encoded bytes.`);
    }
  }
  const payload = {
    v: INVITE_VERSION,
    relay,
    room,
    relaySecret,
    contentSecret
  };
  return PREFIX + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function parseInvite(value) {
  const text = String(value || '').trim();
  if (!text.startsWith(PREFIX)) {
    throw new InviteError('This is not a CodeGroups invite.');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(text.slice(PREFIX.length), 'base64url').toString('utf8'));
  } catch {
    throw new InviteError('The invite is damaged.');
  }
  if (!payload || payload.v !== INVITE_VERSION) {
    throw new InviteError('The invite version is not supported.');
  }
  if (!payload.relay || typeof payload.relay !== 'string') {
    throw new InviteError('The invite has no relay address.');
  }
  if (!isRoom(payload.room)) {
    throw new InviteError('The invite has no valid room id.');
  }
  for (const [name, secret] of [['relay secret', payload.relaySecret], ['content secret', payload.contentSecret]]) {
    if (!isBase64(secret) || Buffer.from(secret, 'base64').length !== SECRET_BYTES) {
      throw new InviteError(`The invite ${name} is invalid.`);
    }
  }
  return {
    version: payload.v,
    relay: payload.relay,
    room: payload.room,
    relaySecret: payload.relaySecret,
    contentSecret: payload.contentSecret
  };
}

function newContentSecret() {
  return randomSecret();
}

module.exports = { InviteError, INVITE_VERSION, PREFIX, createInvite, newContentSecret, newRoomId, parseInvite };
