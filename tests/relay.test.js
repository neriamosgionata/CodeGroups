const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { FrameDecoder, KIND_CONTROL, decodeJson, encode } = require('../shared/framing');
const { randomHex, randomSecret } = require('../shared/crypto');
const { createRelay, relayProof } = require('../relay/server');

const secret = randomSecret();
const rooms = [];

function makeClient(port) {
  const socket = net.connect(port, '127.0.0.1');
  const decoder = new FrameDecoder();
  const messages = [];
  const waiters = [];
  socket.on('data', (chunk) => {
    for (const frame of decoder.push(chunk)) {
      const message = decodeJson(frame);
      const waiter = waiters.shift();
      if (waiter) {
        waiter(message);
      } else {
        messages.push(message);
      }
    }
  });
  return {
    socket,
    send(message) {
      socket.write(encode(KIND_CONTROL, message));
    },
    next() {
      if (messages.length > 0) {
        return Promise.resolve(messages.shift());
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for a message')), 3000);
        waiters.push((message) => {
          clearTimeout(timer);
          resolve(message);
        });
      });
    },
    close() {
      socket.destroy();
    }
  };
}

async function startRelay(options = {}) {
  const relay = createRelay({ secret, graceMs: 200, ...options });
  const address = await relay.listen(0, '127.0.0.1');
  rooms.push(relay);
  return { relay, port: address.port };
}

async function authenticate(client, room, role) {
  const challenge = await client.next();
  assert.equal(challenge.t, 'challenge');
  const clientNonce = randomHex(8);
  client.send({
    t: 'auth',
    v: 1,
    room,
    role,
    nonce: challenge.nonce,
    clientNonce,
    proof: relayProof(secret, room, role, challenge.nonce, clientNonce)
  });
  return client.next();
}

test.afterEach(async () => {
  await Promise.all(rooms.splice(0).map((relay) => relay.close()));
});

test('host and guest join, then data routes both ways', async () => {
  const { port } = await startRelay();
  const room = `room-${randomHex(4)}`;
  const host = makeClient(port);
  const guest = makeClient(port);

  const hostReady = await authenticate(host, room, 'host');
  assert.equal(hostReady.t, 'ready');
  assert.equal(hostReady.role, 'host');

  const guestReady = await authenticate(guest, room, 'guest');
  assert.equal(guestReady.t, 'ready');
  const joined = await host.next();
  assert.equal(joined.t, 'guest-joined');

  guest.send({ t: 'data', payload: 'AAAA' });
  const toHost = await host.next();
  assert.equal(toHost.t, 'data');
  assert.equal(toHost.from, guestReady.id);

  host.send({ t: 'data', payload: 'BBBB', to: guestReady.id });
  const toGuest = await guest.next();
  assert.equal(toGuest.t, 'data');
  assert.equal(toGuest.from, 'host');

  host.close();
  guest.close();
});

test('a wrong proof is rejected uniformly', async () => {
  const { port } = await startRelay();
  const client = makeClient(port);
  const challenge = await client.next();
  client.send({
    t: 'auth',
    v: 1,
    room: 'room-x',
    role: 'guest',
    nonce: challenge.nonce,
    clientNonce: 'n',
    proof: Buffer.alloc(32).toString('base64')
  });
  const error = await client.next();
  assert.equal(error.t, 'error');
  assert.equal(error.code, 'auth');
  client.close();
});

test('a second host claim is refused and leaves the first host routing', async () => {
  const { port } = await startRelay();
  const room = `room-${randomHex(4)}`;
  const first = makeClient(port);
  await authenticate(first, room, 'host');

  const second = makeClient(port);
  const refused = await authenticate(second, room, 'host');
  assert.equal(refused.code, 'room-taken');

  const guest = makeClient(port);
  const guestReady = await authenticate(guest, room, 'guest');
  await first.next();
  guest.send({ t: 'data', payload: 'AAAA' });
  const forwarded = await first.next();
  assert.equal(forwarded.from, guestReady.id);

  first.close();
  guest.close();
});

test('an unknown room and a full room are distinct after auth', async () => {
  const { port } = await startRelay({ });
  const missing = makeClient(port);
  const missingResult = await authenticate(missing, 'no-such-room', 'guest');
  assert.equal(missingResult.code, 'not-found');

  const room = `room-${randomHex(4)}`;
  const host = makeClient(port);
  await authenticate(host, room, 'host');
  const guests = [];
  for (let i = 0; i < 8; i += 1) {
    const guest = makeClient(port);
    const ready = await authenticate(guest, room, 'guest');
    assert.equal(ready.t, 'ready');
    guests.push(guest);
  }
  const ninth = makeClient(port);
  const full = await authenticate(ninth, room, 'guest');
  assert.equal(full.code, 'full');
  host.close();
  guests.forEach((guest) => guest.close());
});

test('host loss keeps the room for the grace window and resumes', async () => {
  const { port } = await startRelay({ graceMs: 500 });
  const room = `room-${randomHex(4)}`;
  const host = makeClient(port);
  const guest = makeClient(port);
  await authenticate(host, room, 'host');
  const guestReady = await authenticate(guest, room, 'guest');
  await host.next();

  host.close();
  const bye = await guest.next();
  assert.equal(bye.code, 'host-lost');

  const returningGuest = makeClient(port);
  const paused = await authenticate(returningGuest, room, 'guest');
  assert.equal(paused.t, 'ready');

  const returningHost = makeClient(port);
  const resumed = await authenticate(returningHost, room, 'host');
  assert.equal(resumed.t, 'ready');
  const joined = await returningHost.next();
  assert.equal(joined.t, 'guest-joined');
  assert.equal(joined.id, paused.id);
  assert.notEqual(guestReady.id, paused.id);

  returningHost.close();
  returningGuest.close();
});

test('grace expiry ends the room', async () => {
  const { port } = await startRelay({ graceMs: 60 });
  const room = `room-${randomHex(4)}`;
  const host = makeClient(port);
  await authenticate(host, room, 'host');
  host.close();
  await new Promise((resolve) => setTimeout(resolve, 160));

  const late = makeClient(port);
  const ended = await authenticate(late, room, 'guest');
  assert.equal(ended.code, 'ended');
  late.close();
});
