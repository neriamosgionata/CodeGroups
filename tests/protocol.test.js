const test = require('node:test');
const assert = require('node:assert/strict');
const { PROTOCOL_VERSION, ProtocolError, isBase64, validateInner, validateRelayMessage } = require('../shared/protocol');

const auth = {
  t: 'auth',
  v: PROTOCOL_VERSION,
  room: 'room-1',
  role: 'guest',
  nonce: 'n1',
  clientNonce: 'n2',
  proof: Buffer.alloc(32).toString('base64')
};

test('valid relay messages pass', () => {
  assert.equal(validateRelayMessage(auth), auth);
  assert.equal(validateRelayMessage({ t: 'ready', role: 'host', id: 'h', room: 'room-1' }).role, 'host');
  assert.equal(validateRelayMessage({ t: 'data', payload: 'AAAA', to: 'g1' }).to, 'g1');
});

test('invalid auth fields are rejected', () => {
  assert.throws(() => validateRelayMessage({ ...auth, v: 99 }), ProtocolError);
  assert.throws(() => validateRelayMessage({ ...auth, room: '../x' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ ...auth, role: 'admin' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ ...auth, proof: '!' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ ...auth, nonce: '' }), ProtocolError);
});

test('unknown and malformed relay messages are rejected', () => {
  assert.throws(() => validateRelayMessage({ t: 'nope' }), ProtocolError);
  assert.throws(() => validateRelayMessage(null), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'error', message: 'x' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'bye' }), ProtocolError);
});

test('inner message kinds are validated', () => {
  assert.equal(validateInner({ k: 'op' }).k, 'op');
  assert.throws(() => validateInner({ k: 'execute' }), ProtocolError);
  assert.throws(() => validateInner(null), ProtocolError);
});

test('base64 validation is strict', () => {
  assert.equal(isBase64('AAAA'), true);
  assert.equal(isBase64('AAA'), false);
  assert.equal(isBase64('!!!!'), false);
  assert.equal(isBase64(''), false);
});
