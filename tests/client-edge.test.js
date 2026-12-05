const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { FrameDecoder, KIND_CONTROL, encode } = require('../shared/framing');
const { RelayClient } = require('../src/net/client');

function fakeServer(onConnection) {
  const server = net.createServer((socket) => onConnection(socket));
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

test('control messages queue while the client is disconnected', () => {
  const client = new RelayClient({
    relayUrl: '127.0.0.1:1',
    relaySecret: Buffer.alloc(32).toString('base64'),
    room: 'room',
    role: 'host'
  });
  assert.equal(client.send({ t: 'data', payload: 'AAAA' }), true);
  assert.equal(client.queue.length, 1);
  client.close();
});

test('a malformed relay frame is reported and closes the client', async () => {
  const { server, port } = await fakeServer((socket) => {
    socket.write(encode(KIND_CONTROL, { t: 'nope' }));
  });
  const client = new RelayClient({
    relayUrl: `127.0.0.1:${port}`,
    relaySecret: Buffer.alloc(32).toString('base64'),
    room: 'room',
    role: 'host'
  });
  const error = new Promise((resolve) => client.once('client-error', resolve));
  client.connect();
  await error;
  assert.equal(client.state, 'closed');
  client.close();
  await new Promise((resolve) => server.close(resolve));
});

test('a rejoin control message is surfaced to the session', async () => {
  const { server, port } = await fakeServer((socket) => {
    const decoder = new FrameDecoder();
    socket.on('data', (chunk) => {
      for (const frame of decoder.push(chunk)) {
        const message = JSON.parse(frame.payload.toString());
        if (message.t === 'auth') {
          socket.write(encode(KIND_CONTROL, { t: 'ready', role: 'host', id: 'host', room: 'room' }));
          socket.write(encode(KIND_CONTROL, { t: 'rejoin' }));
        }
      }
    });
    socket.write(encode(KIND_CONTROL, { t: 'challenge', nonce: 'n' }));
  });
  const client = new RelayClient({
    relayUrl: `127.0.0.1:${port}`,
    relaySecret: Buffer.alloc(32).toString('base64'),
    room: 'room',
    role: 'host'
  });
  const rejoined = new Promise((resolve) => client.once('rejoin', resolve));
  client.connect();
  await rejoined;
  assert.equal(client.state, 'connected');
  client.close();
  await new Promise((resolve) => server.close(resolve));
});
