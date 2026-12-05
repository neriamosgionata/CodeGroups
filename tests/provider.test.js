const test = require('node:test');
const assert = require('node:assert/strict');
const { pathFor, readChunk, uriFor } = require('../src/workspace/providerCore');

test('uri mapping round-trips', () => {
  const uri = uriFor('room1', 'src/app.js');
  assert.equal(uri.scheme, 'codegroups');
  assert.equal(uri.authority, 'room1');
  assert.equal(pathFor(uri), 'src/app.js');
});

test('chunks cover a large file and reassemble byte-identically', () => {
  const bytes = Buffer.alloc(200 * 1024 + 7);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = index % 251;
  }
  const assembled = [];
  let offset = 0;
  for (;;) {
    const chunk = readChunk(bytes, offset);
    assembled.push(Buffer.from(chunk.data, 'base64'));
    if (chunk.next === null) {
      break;
    }
    offset = chunk.next;
  }
  assert.ok(assembled.length > 1);
  assert.deepEqual(Buffer.concat(assembled), bytes);
});

test('an empty file yields one empty chunk with no next offset', () => {
  const chunk = readChunk(Buffer.alloc(0), 0);
  assert.equal(chunk.data, '');
  assert.equal(chunk.next, null);
});
