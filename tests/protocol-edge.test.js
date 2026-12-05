const test = require('node:test');
const assert = require('node:assert/strict');
const { PROTOCOL_VERSION, ProtocolError, validateInner, validateRelayMessage } = require('../shared/protocol');

test('every relay control message validates', () => {
  const cases = [
    { t: 'challenge', nonce: 'abc' },
    { t: 'ready', role: 'guest', id: 'g1', room: 'r1' },
    { t: 'ping' },
    { t: 'pong' },
    { t: 'rejoin' },
    { t: 'guest-joined', id: 'g1' },
    { t: 'guest-left', id: 'g1' },
    { t: 'bye', code: 'host-ended' },
    { t: 'error', code: 'auth', message: 'no' }
  ];
  for (const message of cases) {
    assert.equal(validateRelayMessage(message), message);
  }
});

test('data messages require a valid payload and optional addresses', () => {
  assert.equal(validateRelayMessage({ t: 'data', payload: 'AAAA' }).payload, 'AAAA');
  assert.equal(validateRelayMessage({ t: 'data', payload: 'AAAA', to: 'g1' }).to, 'g1');
  assert.equal(validateRelayMessage({ t: 'data', payload: 'AAAA', from: 'g1' }, { inbound: true }).from, 'g1');
  assert.throws(() => validateRelayMessage({ t: 'data', payload: '!!!' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'data', payload: 'AAAA', to: 1 }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'data', payload: 'AAAA', from: 1 }, { inbound: true }), ProtocolError);
});

test('malformed ready, join, and error messages are rejected', () => {
  assert.throws(() => validateRelayMessage({ t: 'ready', id: 'g1', room: 'r1' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'ready', role: 'guest', room: 'r1' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'guest-joined' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'error', code: 'auth' }), ProtocolError);
  assert.throws(() => validateRelayMessage({ t: 'welcome' }), ProtocolError);
});

test('every inner kind is accepted and unknown kinds are rejected', () => {
  for (const kind of ['hello', 'op', 'ack', 'snapshot', 'presence', 'follow', 'save', 'saved', 'roster', 'request', 'response', 'resync', 'error']) {
    assert.equal(validateInner({ k: kind }).k, kind);
  }
  assert.throws(() => validateInner({ k: 'run' }), ProtocolError);
  assert.throws(() => validateInner([]), ProtocolError);
});

test('protocol version is one', () => {
  assert.equal(PROTOCOL_VERSION, 1);
});
