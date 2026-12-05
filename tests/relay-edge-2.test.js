const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { FrameDecoder, KIND_CONTROL, encode } = require('../shared/framing');
const { randomHex, randomSecret, relayProof } = require('../shared/crypto');
const { createRelay } = require('../relay/server');

const secret = randomSecret();
const relays = [];
const sockets = [];

async function start(options = {}) {
  const relay = createRelay({ secret, maintenanceMs: 10, ...options });
  const address = await relay.listen(0, '127.0.0.1');
  relays.push(relay);
  return address.port;
}

function raw(port) {
  const socket = net.connect(port, '127.0.0.1');
  sockets.push(socket);
  const decoder = new FrameDecoder();
  const messages = [];
  const waiters = [];
  socket.on('data', (chunk) => {
    for (const frame of decoder.push(chunk)) {
      const message = JSON.parse(frame.payload.toString());
      const waiter = waiters.shift();
      if (waiter) {
        waiter(message);
      } else {
        messages.push(message);
      }
    }
  });
  const closed = new Promise((resolve) => socket.on('close', resolve));
  return {
    socket,
    closed,
    send(message) {
      socket.write(encode(KIND_CONTROL, message));
    },
    next() {
      if (messages.length) {
        return Promise.resolve(messages.shift());
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out')), 2000);
        waiters.push((message) => {
          clearTimeout(timer);
          resolve(message);
        });
      });
    }
  };
}

async function auth(port, room, role) {
  const client = raw(port);
  const challenge = await client.next();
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
  return { client, response: await client.next() };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  await Promise.all(relays.splice(0).map((relay) => relay.close()));
});

test('the global connection cap rejects a second connection', async () => {
  const port = await start({ maxConnections: 1 });
  const first = raw(port);
  await first.next();
  const second = raw(port);
  await Promise.race([
    second.closed,
    sleep(400).then(() => {
      throw new Error('second connection stayed alive');
    })
  ]);
});

test('host data addressed to a missing guest is ignored without closing', async () => {
  const port = await start();
  const { client, response } = await auth(port, `room-${randomHex(4)}`, 'host');
  assert.equal(response.t, 'ready');
  client.send({ t: 'data', payload: 'AAAA', to: 'missing' });
  client.send({ t: 'ping' });
  const pong = await client.next();
  assert.equal(pong.t, 'pong');
});

test('a guest joining a paused room is told to rejoin when the host returns', async () => {
  const port = await start({ graceMs: 400, idleMs: 4000, pingMs: 1000 });
  const room = `room-${randomHex(4)}`;
  const host = await auth(port, room, 'host');
  host.client.socket.destroy();
  await sleep(30);

  const guest = await auth(port, room, 'guest');
  assert.equal(guest.response.t, 'ready');

  const returningHost = await auth(port, room, 'host');
  assert.equal(returningHost.response.t, 'ready');
  const joined = await returningHost.client.next();
  assert.equal(joined.t, 'guest-joined');

  const rejoin = await guest.client.next();
  assert.equal(rejoin.t, 'rejoin');
});

test('a guest can send before the host returns without breaking the room', async () => {
  const port = await start({ graceMs: 400, idleMs: 4000, pingMs: 1000 });
  const room = `room-${randomHex(4)}`;
  const host = await auth(port, room, 'host');
  host.client.socket.destroy();
  await sleep(30);
  const guest = await auth(port, room, 'guest');
  guest.client.send({ t: 'data', payload: 'AAAA' });
  const returningHost = await auth(port, room, 'host');
  assert.equal(returningHost.response.t, 'ready');
  const joined = await returningHost.client.next();
  assert.equal(joined.t, 'guest-joined');
});
