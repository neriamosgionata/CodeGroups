const test = require('node:test');
const assert = require('node:assert/strict');
const { randomHex, randomSecret } = require('../shared/crypto');
const { createRelay } = require('../relay/server');
const { RelayClient } = require('../src/net/client');

const secret = randomSecret();
const relays = [];
const clients = [];

async function start() {
  const relay = createRelay({ secret, graceMs: 3000 });
  const address = await relay.listen(0, '127.0.0.1');
  relays.push(relay);
  return { relay, port: address.port };
}

function makeClient(port, room, role) {
  const client = new RelayClient({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, room, role });
  clients.push(client);
  return client;
}

function once(client, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 4000);
    client.once(event, (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

test.afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.close();
  }
  await Promise.all(relays.splice(0).map((relay) => relay.close()));
});

test('a client authenticates and exchanges data through the relay', async () => {
  const { port } = await start();
  const room = `room-${randomHex(4)}`;
  const host = makeClient(port, room, 'host');
  host.connect();
  const hostReady = await once(host, 'ready');
  assert.equal(hostReady.role, 'host');

  const guest = makeClient(port, room, 'guest');
  guest.connect();
  const guestReady = await once(guest, 'ready');
  assert.equal(guestReady.role, 'guest');

  const joined = await once(host, 'guest-joined');
  assert.equal(joined.id, guestReady.id);

  const toHost = once(host, 'data');
  guest.sendData('AAAA');
  const hostData = await toHost;
  assert.equal(hostData.payload, 'AAAA');
  assert.equal(hostData.from, guestReady.id);

  const toGuest = once(guest, 'data');
  host.sendData('BBBB', guestReady.id);
  const guestData = await toGuest;
  assert.equal(guestData.payload, 'BBBB');
  assert.equal(guestData.from, 'host');
});

test('a dropped client reconnects and re-authenticates', async () => {
  const { port } = await start();
  const room = `room-${randomHex(4)}`;
  const host = makeClient(port, room, 'host');
  host.connect();
  await once(host, 'ready');

  const states = [];
  host.on('state', (state) => states.push(state));
  host.socket.destroy();
  const ready = await once(host, 'ready');
  assert.equal(ready.role, 'host');
  assert.ok(states.includes('offline'));
});

test('a rejected credential is terminal', async () => {
  const { port } = await start();
  const room = `room-${randomHex(4)}`;
  const guest = makeClient(port, room, 'guest');
  guest.relaySecret = randomSecret();
  guest.connect();
  const error = await once(guest, 'relay-error');
  assert.equal(error.code, 'auth');
  assert.equal(guest.state, 'closed');
});
