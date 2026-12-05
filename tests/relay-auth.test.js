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

async function auth(port, { room = `room-${randomHex(4)}`, role = 'host', version = 1, badProof = false, badNonce = false } = {}) {
  const client = raw(port);
  const challenge = await client.next();
  const clientNonce = randomHex(8);
  client.send({
    t: 'auth',
    v: version,
    room,
    role,
    nonce: badNonce ? 'wrong' : challenge.nonce,
    clientNonce,
    proof: badProof ? Buffer.alloc(32).toString('base64') : relayProof(secret, room, role, challenge.nonce, clientNonce)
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

test('an unauthenticated connection is closed after the auth window', async () => {
  const port = await start({ authTimeoutMs: 60 });
  const client = raw(port);
  await client.next();
  await Promise.race([
    client.closed,
    sleep(500).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('malformed auth messages and non-auth first frames are rejected', async () => {
  const port = await start();
  const client = raw(port);
  await client.next();
  client.send({ t: 'ping' });
  await Promise.race([
    client.closed,
    sleep(500).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('a wrong protocol version, nonce, room, or role is rejected', async () => {
  const port = await start();
  for (const options of [
    { version: 2 },
    { badNonce: true },
    { room: '../x' },
    { role: 'admin' },
    { badProof: true }
  ]) {
    const { client, response } = await auth(port, options);
    assert.equal(response.code, 'auth');
    await client.closed;
  }
});

test('a host data frame without a recipient is refused without closing', async () => {
  const port = await start();
  const { client, response } = await auth(port);
  assert.equal(response.t, 'ready');
  client.send({ t: 'data', payload: 'AAAA' });
  const error = await client.next();
  assert.equal(error.code, 'bad-route');
  client.send({ t: 'ping' });
  const pong = await client.next();
  assert.equal(pong.t, 'pong');
});

test('an authenticated client closes on bye', async () => {
  const port = await start();
  const { client } = await auth(port);
  client.send({ t: 'bye', code: 'done' });
  await client.closed;
});

test('a host re-creating an ended room is refused', async () => {
  const port = await start({ graceMs: 40 });
  const room = `room-${randomHex(4)}`;
  const first = await auth(port, { room, role: 'host' });
  first.client.socket.destroy();
  await sleep(120);
  const second = await auth(port, { room, role: 'host' });
  assert.equal(second.response.code, 'ended');
});
