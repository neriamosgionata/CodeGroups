const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { KIND_CONTROL, encode } = require('../shared/framing');
const { RelayClient } = require('../src/net/client');

const secret = Buffer.alloc(32).toString('base64');

function fakeServer(onConnection) {
  const server = net.createServer((socket) => onConnection(socket));
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function clientFor(port, options = {}) {
  return new RelayClient({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, room: 'room', role: 'host', ...options });
}

test('the control queue is bounded', () => {
  const client = new RelayClient({ relayUrl: '127.0.0.1:1', relaySecret: secret, room: 'room', role: 'host', maxQueued: 1 });
  assert.equal(client.send({ t: 'data', payload: 'AA' }), true);
  assert.equal(client.send({ t: 'data', payload: 'BB' }), false);
  client.close();
});

test('a host-ended bye is terminal', async () => {
  const { server, port } = await fakeServer((socket) => {
    socket.write(encode(KIND_CONTROL, { t: 'challenge', nonce: 'n' }));
    socket.on('data', () => {
      socket.write(encode(KIND_CONTROL, { t: 'ready', role: 'host', id: 'host', room: 'room' }));
      socket.write(encode(KIND_CONTROL, { t: 'bye', code: 'host-ended' }));
    });
  });
  const client = clientFor(port);
  const bye = new Promise((resolve) => client.once('bye', resolve));
  client.connect();
  await bye;
  assert.equal(client.state, 'closed');
  client.close();
  await new Promise((resolve) => server.close(resolve));
});

test('a terminal room-taken error closes instead of reconnecting', async () => {
  const { server, port } = await fakeServer((socket) => {
    socket.write(encode(KIND_CONTROL, { t: 'challenge', nonce: 'n' }));
    socket.on('data', () => {
      socket.write(encode(KIND_CONTROL, { t: 'ready', role: 'host', id: 'host', room: 'room' }));
      socket.write(encode(KIND_CONTROL, { t: 'error', code: 'room-taken', message: 'no' }));
    });
  });
  const client = clientFor(port);
  const error = new Promise((resolve) => client.once('relay-error', resolve));
  client.connect();
  assert.equal((await error).code, 'room-taken');
  assert.equal(client.state, 'closed');
  client.close();
  await new Promise((resolve) => server.close(resolve));
});

test('a malformed JSON frame is reported', async () => {
  const { server, port } = await fakeServer((socket) => {
    const payload = Buffer.from('{bad', 'utf8');
    const header = Buffer.alloc(5);
    header.writeUInt32BE(payload.length, 0);
    header.writeUInt8(1, 4);
    socket.write(Buffer.concat([header, payload]));
  });
  const client = clientFor(port);
  const error = new Promise((resolve) => client.once('client-error', resolve));
  client.connect();
  await error;
  assert.equal(client.state, 'closed');
  client.close();
  await new Promise((resolve) => server.close(resolve));
});

test('a non-terminal relay error keeps the client connected', async () => {
  let receivedPong = false;
  const { server, port } = await fakeServer((socket) => {
    const { FrameDecoder } = require('../shared/framing');
    const decoder = new FrameDecoder();
    socket.on('data', (chunk) => {
      for (const frame of decoder.push(chunk)) {
        const message = JSON.parse(frame.payload.toString());
        if (message.t === 'auth') {
          socket.write(encode(KIND_CONTROL, { t: 'ready', role: 'host', id: 'host', room: 'room' }));
          socket.write(encode(KIND_CONTROL, { t: 'error', code: 'bad-route', message: 'ignored' }));
          socket.write(encode(KIND_CONTROL, { t: 'ping' }));
        } else if (message.t === 'pong') {
          receivedPong = true;
        }
      }
    });
    socket.write(encode(KIND_CONTROL, { t: 'challenge', nonce: 'n' }));
  });
  const client = clientFor(port);
  const error = new Promise((resolve) => client.once('relay-error', resolve));
  client.connect();
  assert.equal((await error).code, 'bad-route');
  assert.equal(client.state, 'connected');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(receivedPong, true);
  client.close();
  await new Promise((resolve) => server.close(resolve));
});

test('a connection error is surfaced without crashing', async () => {
  const client = clientFor(1);
  const error = new Promise((resolve) => client.once('socket-error', resolve));
  client.connect();
  await error;
  client.close();
});
