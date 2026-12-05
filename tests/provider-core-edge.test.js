const test = require('node:test');
const assert = require('node:assert/strict');
const { CHUNK_BYTES, ProviderError, pathFor, readChunk, uriFor } = require('../src/workspace/providerCore');

test('pathFor rejects foreign schemes and empty paths', () => {
  assert.throws(() => pathFor({ scheme: 'file', path: '/a' }), ProviderError);
  assert.throws(() => pathFor({ scheme: 'codegroups', path: '/' }));
});

test('uriFor maps a relative path and rejects escapes', () => {
  assert.deepEqual(uriFor('room', './a//b'), { scheme: 'codegroups', authority: 'room', path: '/a/b' });
  assert.throws(() => uriFor('room', 'a/../b'));
  assert.throws(() => uriFor('room', '../x'));
});

test('readChunk handles offsets at, past, and before the end', () => {
  const bytes = Buffer.from('hello');
  assert.deepEqual(readChunk(bytes, 0, 2), { data: Buffer.from('he').toString('base64'), next: 2 });
  assert.deepEqual(readChunk(bytes, 5, 2), { data: '', next: null });
  assert.deepEqual(readChunk(bytes, 99, 2), { data: '', next: null });
  assert.deepEqual(readChunk(bytes, -1, 2), { data: Buffer.from('he').toString('base64'), next: 2 });
  assert.deepEqual(readChunk(bytes, 0, 0), readChunk(bytes, 0));
  assert.equal(CHUNK_BYTES, 64 * 1024);
});
