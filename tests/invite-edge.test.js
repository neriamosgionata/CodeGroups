const test = require('node:test');
const assert = require('node:assert/strict');
const { InviteError, PREFIX, createInvite, newContentSecret, newRoomId, parseInvite } = require('../src/session/invite');
const { randomSecret } = require('../shared/crypto');

function payloadOf(invite) {
  return JSON.parse(Buffer.from(invite.slice(PREFIX.length), 'base64url').toString('utf8'));
}

function fromPayload(payload) {
  return PREFIX + Buffer.from(JSON.stringify(payload), 'base64url').toString('base64url');
}

test('a damaged base64url body is rejected', () => {
  assert.throws(() => parseInvite(`${PREFIX}!!!!`), InviteError);
});

test('a missing relay, room, or secret is rejected', () => {
  const initial = payloadOf(createInvite({
    relay: 'r:1',
    room: newRoomId(),
    relaySecret: randomSecret(),
    contentSecret: newContentSecret()
  }));
  assert.throws(() => parseInvite(fromPayload({ ...initial, relay: '' })), InviteError);
  assert.throws(() => parseInvite(fromPayload({ ...initial, room: '' })), InviteError);
  assert.throws(() => parseInvite(fromPayload({ ...initial, contentSecret: '' })), InviteError);
  assert.throws(() => parseInvite(fromPayload({ ...initial, relaySecret: undefined })), InviteError);
});

test('an unknown version is rejected', () => {
  const initial = payloadOf(createInvite({
    relay: 'r:1',
    room: newRoomId(),
    relaySecret: randomSecret(),
    contentSecret: newContentSecret()
  }));
  assert.throws(() => parseInvite(fromPayload({ ...initial, v: 2 })), InviteError);
});

test('an invite with surrounding whitespace parses', () => {
  const invite = createInvite({
    relay: 'r:1',
    room: newRoomId(),
    relaySecret: randomSecret(),
    contentSecret: newContentSecret()
  });
  assert.equal(parseInvite(`  ${invite}\n`).relay, 'r:1');
});

test('invite creation rejects an invalid relay or room', () => {
  assert.throws(() => createInvite({ relay: '', room: newRoomId(), relaySecret: randomSecret(), contentSecret: newContentSecret() }), InviteError);
  assert.throws(() => createInvite({ relay: 'r:1', room: '../x', relaySecret: randomSecret(), contentSecret: newContentSecret() }), InviteError);
});
