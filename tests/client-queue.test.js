const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { FrameDecoder, KIND_CONTROL, encode } = require('../shared/framing');
const { RelayClient } = require('../src/net/client');

const secret = Buffer.alloc(32).toString('base64');

test('queued control frames flush once the client is ready', async () => {
  const received = [];
  const server = net.createServer((socket) => {
    const decoder = new FrameDecoder();
    socket.on('data', (chunk) => {
      for (const frame of decoder.push(chunk)) {
        const message = JSON.parse(frame.payload.toString());
        received.push(message);
        if (message.t === 'auth') {
          socket.write(encode(KIND_CONTROL, { t: 'ready', role: 'host', id: 'host', room: 'room' }));
        }
      }
    });
    socket.write(encode(KIND_CONTROL, { t: 'challenge', nonce: 'n' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const client = new RelayClient({ relayUrl: `127.0.0.1:${port}`, relaySecret: secret, room: 'room', role: 'host' });
  client.send({ t: 'data', payload: 'AA' });
  assert.equal(client.queue.length, 1);
  const ready = new Promise((resolve) => client.once('ready', resolve));
  client.connect();
  await ready;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(client.queue.length, 0);
  assert.ok(received.some((message) => message.t === 'data' && message.payload === 'AA'));
  client.close();
  await new Promise((resolve) => server.close(resolve));
});
