const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs } = require('../relay/server');

test('relay arguments parse with defaults', () => {
  assert.deepEqual(parseArgs([]), { port: 8787, host: '0.0.0.0', secret: '' });
});

test('relay arguments accept port, host, and secret', () => {
  assert.deepEqual(parseArgs(['--port', '9000', '--host', '127.0.0.1', '--secret', 'abc']), {
    port: 9000,
    host: '127.0.0.1',
    secret: 'abc'
  });
});
