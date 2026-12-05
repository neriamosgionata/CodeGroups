const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelError, guestAccept, guestHello, hostAccept } = require('../src/session/channel');
const { randomHex, randomSecret } = require('../shared/crypto');

const contentSecret = randomSecret();
const room = 'room-1';
const guestId = randomHex(6);

function pair(secret = contentSecret) {
  const hello = guestHello({ contentSecret: secret, room, guestId });
  const { reply, channel: hostChannel } = hostAccept({ contentSecret: secret, room, guestId, hello: hello.message });
  const guestChannel = guestAccept({
    contentSecret: secret,
    room,
    guestId,
    hello: hello.message,
    reply
  });
  return { hostChannel, guestChannel, hello, reply };
}

test('guest and host derive matching channels', () => {
  const { hostChannel, guestChannel } = pair();
  const payload = guestChannel.send({ k: 'op', text: 'hello' });
  assert.deepEqual(hostChannel.receive(payload), { k: 'op', text: 'hello' });

  const back = hostChannel.send({ k: 'ack', version: 1 });
  assert.deepEqual(guestChannel.receive(back), { k: 'ack', version: 1 });
});

test('a wrong content secret fails the handshake', () => {
  const hello = guestHello({ contentSecret, room, guestId });
  assert.throws(
    () => hostAccept({ contentSecret: randomSecret(), room, guestId, hello: hello.message }),
    ChannelError
  );
});

test('a tampered ciphertext is rejected', () => {
  const { hostChannel, guestChannel } = pair();
  const payload = guestChannel.send({ k: 'op', text: 'x' });
  const bytes = Buffer.from(payload, 'base64');
  bytes[0] ^= 1;
  assert.throws(() => hostChannel.receive(bytes.toString('base64')), Error);
});

test('a replayed frame is rejected', () => {
  const { hostChannel, guestChannel } = pair();
  const payload = guestChannel.send({ k: 'op', text: 'x' });
  assert.deepEqual(hostChannel.receive(payload), { k: 'op', text: 'x' });
  assert.throws(() => hostChannel.receive(payload), Error);
});
