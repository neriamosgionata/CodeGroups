const PROTOCOL_VERSION = 1;

class ProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProtocolError';
  }
}

function fail(message) {
  throw new ProtocolError(message);
}

function isText(value, max = 512) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isBase64(value, max = 4096) {
  if (!isText(value, max)) {
    return false;
  }
  return /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0;
}

function isRoom(value) {
  return isText(value, 128) && /^[A-Za-z0-9_-]+$/.test(value);
}

function checkVersion(value) {
  if (value !== PROTOCOL_VERSION) {
    fail('Unsupported protocol version.');
  }
}

function validateRelayMessage(message, options = {}) {
  const inbound = Boolean(options.inbound);
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    fail('Message must be an object.');
  }
  const type = message.t;
  switch (type) {
    case 'challenge':
      isText(message.nonce, 128) || fail('challenge.nonce is required.');
      return message;
    case 'auth':
      checkVersion(message.v);
      isRoom(message.room) || fail('auth.room is invalid.');
      (message.role === 'host' || message.role === 'guest') || fail('auth.role is invalid.');
      isText(message.nonce, 128) || fail('auth.nonce is required.');
      isText(message.clientNonce, 128) || fail('auth.clientNonce is required.');
      isBase64(message.proof, 512) || fail('auth.proof is invalid.');
      return message;
    case 'ready':
      (message.role === 'host' || message.role === 'guest') || fail('ready.role is invalid.');
      isText(message.id, 128) || fail('ready.id is required.');
      isText(message.room, 128) || fail('ready.room is required.');
      return message;
    case 'data':
      isBase64(message.payload, 6 * 1024 * 1024) || fail('data.payload is invalid.');
      if (message.to !== undefined && !isText(message.to, 128)) {
        fail('data.to is invalid.');
      }
      if (inbound && message.from !== undefined && !isText(message.from, 128)) {
        fail('data.from is invalid.');
      }
      return message;
    case 'guest-joined':
    case 'guest-left':
      isText(message.id, 128) || fail(`${type}.id is required.`);
      return message;
    case 'ping':
    case 'pong':
    case 'rejoin':
      return message;
    case 'bye':
      isText(message.code, 64) || fail('bye.code is required.');
      return message;
    case 'error':
      isText(message.code, 64) || fail('error.code is required.');
      isText(message.message || 'error', 512) || fail('error.message is invalid.');
      return message;
    default:
      fail('Unknown relay message.');
  }
}

const INNER_KINDS = new Set([
  'hello',
  'op',
  'ack',
  'snapshot',
  'presence',
  'follow',
  'save',
  'saved',
  'roster',
  'request',
  'response',
  'resync',
  'error'
]);

function validateInner(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    fail('Inner message must be an object.');
  }
  if (!INNER_KINDS.has(message.k)) {
    fail('Unknown inner message kind.');
  }
  return message;
}

module.exports = {
  INNER_KINDS,
  PROTOCOL_VERSION,
  ProtocolError,
  isBase64,
  isRoom,
  isText,
  validateInner,
  validateRelayMessage
};
