const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelError, guestAccept, guestHello, hostAccept } = require('../src/session/channel');
const { randomHex, randomSecret } = require('../shared/crypto');

const secret = randomSecret();
const room = 'room';
const guestId = randomHex(4);

test('a guest hello for another room or version is rejected', () => {
  const hello = guestHello({ contentSecret: secret, room, guestId });
  assert.throws(() => hostAccept({ contentSecret: secret, room: 'other', guestId, hello: hello.message }), ChannelError);
  assert.throws(() => hostAccept({ contentSecret: secret, room, guestId, hello: { ...hello.message, v: 2 } }), ChannelError);
  assert.throws(() => hostAccept({ contentSecret: secret, room, guestId: 'other', hello: hello.message }), ChannelError);
});

test('a guest hello without a valid proof is rejected', () => {
  const hello = guestHello({ contentSecret: secret, room, guestId });
  assert.throws(
    () => hostAccept({ contentSecret: secret, room, guestId, hello: { ...hello.message, proof: Buffer.alloc(32).toString('base64') } }),
    ChannelError
  );
});

test('a host reply for another guest or with a bad proof is rejected', () => {
  const hello = guestHello({ contentSecret: secret, room, guestId });
  const accepted = hostAccept({ contentSecret: secret, room, guestId, hello: hello.message });
  assert.throws(
    () => guestAccept({ contentSecret: secret, room, guestId: 'other', hello: hello.message, reply: accepted.reply }),
    ChannelError
  );
  assert.throws(
    () => guestAccept({
      contentSecret: secret,
      room,
      guestId,
      hello: hello.message,
      reply: { ...accepted.reply, proof: Buffer.alloc(32).toString('base64') }
    }),
    ChannelError
  );
});
