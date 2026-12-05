const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assembleChunks,
  chunkBuffer,
  decodeRead,
  pathFor,
  readPayload,
  uriFor
} = require('../src/workspace/providerCore');

test('uri mapping round-trips', () => {
  const uri = uriFor('room1', 'src/app.js');
  assert.equal(uri.scheme, 'codegroups');
  assert.equal(uri.authority, 'room1');
  assert.equal(pathFor(uri), 'src/app.js');
});

test('chunks assemble byte-identically for a large file', () => {
  const bytes = Buffer.alloc(200 * 1024 + 7);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = index % 251;
  }
  const payload = readPayload(bytes, 4);
  assert.ok(payload.data.length > 1);
  const decoded = decodeRead(payload);
  assert.equal(decoded.version, 4);
  assert.deepEqual(decoded.bytes, bytes);
});

test('an empty file has no chunks and round-trips', () => {
  const chunks = chunkBuffer(Buffer.alloc(0));
  assert.equal(chunks.length, 0);
  assert.equal(assembleChunks(chunks).length, 0);
});

test('a malformed read response is rejected', () => {
  assert.throws(() => decodeRead({ data: 'nope', version: 1 }));
  assert.throws(() => decodeRead({ data: [], version: 'x' }));
});
