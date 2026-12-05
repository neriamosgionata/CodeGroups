const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeEnvelope, decodeEnvelope, guestAccept, guestHello, hostAccept } = require('../src/session/channel');
const { randomHex, randomSecret } = require('../shared/crypto');
const { createRelay } = require('../relay/server');
const { RelayClient } = require('../src/net/client');

const secret = randomSecret();
const relayInstances = [];
const clients = [];

async function start() {
  const relay = createRelay({ secret, graceMs: 2000 });
  const address = await relay.listen(0, '127.0.0.1');
  relayInstances.push(relay);
  return address.port;
}

function client(port, room, role) {
  const instance = new RelayClient({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, room, role });
  clients.push(instance);
  instance.connect();
  return instance;
}

function once(instance, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 4000);
    instance.once(event, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

test.afterEach(async () => {
  for (const instance of clients.splice(0)) {
    instance.close();
  }
  await Promise.all(relayInstances.splice(0).map((relay) => relay.close()));
});

test('a guest and host establish an encrypted channel through the relay', async () => {
  const port = await start();
  const room = `room-${randomHex(4)}`;
  const contentSecret = randomSecret();
  const host = client(port, room, 'host');
  const hostReady = await once(host, 'ready');
  const joined = once(host, 'guest-joined');
  const guest = client(port, room, 'guest');
  const guestReady = await once(guest, 'ready');
  await joined;

  const hello = guestHello({ contentSecret, room, guestId: guestReady.id });
  guest.sendData(encodeEnvelope(hello.message));
  const helloFrame = await once(host, 'data');
  const accepted = hostAccept({ contentSecret, room, guestId: guestReady.id, hello: decodeEnvelope(helloFrame.payload) });
  host.sendData(encodeEnvelope(accepted.reply), guestReady.id);
  const replyFrame = await once(guest, 'data');
  const channel = guestAccept({
    contentSecret,
    room,
    guestId: guestReady.id,
    hello: hello.message,
    reply: decodeEnvelope(replyFrame.payload)
  });

  const wire = channel.send({ k: 'op', path: 'a.txt', op: { opId: 'x', baseVersion: 0, start: 0, end: 0, text: 'Y' } });
  guest.sendData(wire);
  const opFrame = await once(host, 'data');
  const received = accepted.channel.receive(opFrame.payload);
  assert.equal(received.k, 'op');
  assert.equal(received.op.text, 'Y');
  assert.equal(received.op.opId, 'x');

  const ack = accepted.channel.send({ k: 'ack', path: 'a.txt', opId: 'x', version: 1 });
  host.sendData(ack, guestReady.id);
  const ackFrame = await once(guest, 'data');
  assert.equal(channel.receive(ackFrame.payload).version, 1);
  assert.equal(hostReady.role, 'host');
});
