const test = require('node:test');
const assert = require('node:assert/strict');
const { InviteError, PREFIX, createInvite, newContentSecret, newRoomId, parseInvite } = require('../src/session/invite');
const { randomSecret } = require('../shared/crypto');

const relaySecret = randomSecret();
const contentSecret = newContentSecret();

test('invite round-trips', () => {
  const invite = createInvite({ relay: 'relay.example:8787', room: newRoomId(), relaySecret, contentSecret });
  assert.ok(invite.startsWith(PREFIX));
  const parsed = parseInvite(invite);
  assert.equal(parsed.relay, 'relay.example:8787');
  assert.equal(parsed.relaySecret, relaySecret);
  assert.equal(parsed.contentSecret, contentSecret);
});

test('invite rejects a missing prefix, bad version, and bad room', () => {
  assert.throws(() => parseInvite('nope'), InviteError);
  const invite = createInvite({ relay: 'r:1', room: newRoomId(), relaySecret, contentSecret });
  const payload = JSON.parse(Buffer.from(invite.slice(PREFIX.length), 'base64url').toString());
  const badVersion = PREFIX + Buffer.from(JSON.stringify({ ...payload, v: 9 })).toString('base64url');
  assert.throws(() => parseInvite(badVersion), InviteError);
  const badRoom = PREFIX + Buffer.from(JSON.stringify({ ...payload, room: '../x' })).toString('base64url');
  assert.throws(() => parseInvite(badRoom), InviteError);
});

test('an oversized invite is rejected before parsing', () => {
  assert.throws(() => parseInvite(`${PREFIX}${'A'.repeat(20_000)}`), InviteError);
});

test('invite rejects short or malformed secrets', () => {
  assert.throws(() => createInvite({ relay: 'r:1', room: newRoomId(), relaySecret: 'short', contentSecret }), InviteError);
  const invite = createInvite({ relay: 'r:1', room: newRoomId(), relaySecret, contentSecret });
  const payload = JSON.parse(Buffer.from(invite.slice(PREFIX.length), 'base64url').toString());
  const short = PREFIX + Buffer.from(JSON.stringify({ ...payload, contentSecret: 'AAAA' })).toString('base64url');
  assert.throws(() => parseInvite(short), InviteError);
});

test('content secrets are independent per invite', () => {
  assert.notEqual(newContentSecret(), newContentSecret());
  assert.notEqual(newRoomId(), newRoomId());
});
