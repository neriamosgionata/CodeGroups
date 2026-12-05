const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { FrameDecoder, KIND_CONTROL, encode } = require('../shared/framing');
const { randomHex, relayProof, randomSecret } = require('../shared/crypto');
const { createRelay } = require('../relay/server');
const { RelayClient } = require('../src/net/client');

const secret = randomSecret();
const relays = [];
const sockets = [];

async function start(options = {}) {
  const relay = createRelay({ secret, maintenanceMs: 10, ...options });
  const address = await relay.listen(0, '127.0.0.1');
  relays.push(relay);
  return { relay, port: address.port };
}

function raw(port) {
  const socket = net.connect(port, '127.0.0.1');
  sockets.push(socket);
  const decoder = new FrameDecoder();
  const messages = [];
  const waiters = [];
  socket.on('data', (chunk) => {
    for (const frame of decoder.push(chunk)) {
      const { decodeJson } = require('../shared/framing');
      const message = decodeJson(frame);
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

async function authenticate(client, room, role) {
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
  return client.next();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  await Promise.all(relays.splice(0).map((relay) => relay.close()));
});

test('heartbeats keep a quiet authenticated session connected', async () => {
  const { port } = await start({ idleMs: 160, pingMs: 40, pongMs: 30 });
  const client = new RelayClient({
    relayUrl: `127.0.0.1:${port}`,
    relaySecret: secret,
    room: `room-${randomHex(4)}`,
    role: 'host'
  });
  client.connect();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ready timeout')), 3000);
    client.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  await sleep(400);
  assert.equal(client.state, 'connected');
  client.close();
});

test('a peer that stops answering pings is dropped', async () => {
  const { port } = await start({ idleMs: 4000, pingMs: 30, pongMs: 20, maintenanceMs: 10 });
  const client = raw(port);
  await authenticate(client, `room-${randomHex(4)}`, 'host');
  await Promise.race([
    client.closed,
    sleep(800).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('a quiet unresponded connection is closed after the idle window', async () => {
  const { port } = await start({ idleMs: 80, pingMs: 10_000, maintenanceMs: 10 });
  const client = raw(port);
  await authenticate(client, `room-${randomHex(4)}`, 'host');
  await Promise.race([
    client.closed,
    sleep(600).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('a pre-auth frame over the byte budget is rejected', async () => {
  const { port } = await start({ authMaxBytes: 16 });
  const client = raw(port);
  await client.next();
  client.send({
    t: 'auth',
    v: 1,
    room: `room-${randomHex(4)}`,
    role: 'host',
    nonce: 'n',
    clientNonce: 'm',
    proof: 'A'.repeat(64)
  });
  await Promise.race([
    client.closed,
    sleep(600).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('a frame over the hard ceiling closes the connection', async () => {
  const { port } = await start();
  const client = raw(port);
  await authenticate(client, `room-${randomHex(4)}`, 'host');
  const header = Buffer.alloc(5);
  header.writeUInt32BE(5 * 1024 * 1024, 0);
  header.writeUInt8(2, 4);
  client.socket.write(header);
  await Promise.race([
    client.closed,
    sleep(600).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});

test('the per-IP connection cap rejects a second connection', async () => {
  const { port } = await start({ maxPerIp: 1 });
  const first = raw(port);
  await first.next();
  const second = raw(port);
  await Promise.race([
    second.closed,
    sleep(600).then(() => {
      throw new Error('second connection stayed alive');
    })
  ]);
});

test('a malformed authenticated frame closes the connection', async () => {
  const { port } = await start();
  const client = raw(port);
  await authenticate(client, `room-${randomHex(4)}`, 'host');
  const payload = Buffer.from('{bad', 'utf8');
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length, 0);
  header.writeUInt8(1, 4);
  client.socket.write(Buffer.concat([header, payload]));
  await Promise.race([
    client.closed,
    sleep(600).then(() => {
      throw new Error('connection stayed alive');
    })
  ]);
});
