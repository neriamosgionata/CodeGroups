const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { read, requireRelay, parseRelayAddress } = require('../src/config');

test.beforeEach(() => vscode._reset());

test('configuration reads the relay settings and falls back to the OS user name', () => {
  vscode._setConfig({ relayUrl: 'relay.example:8787', relaySecret: 'secret', displayName: '' });
  const config = read();
  assert.equal(config.relayUrl, 'relay.example:8787');
  assert.equal(config.relaySecret, 'secret');
  assert.equal(config.displayName, os.userInfo().username);
});

test('a configured display name wins', () => {
  vscode._setConfig({ relayUrl: 'r:1', relaySecret: 's', displayName: 'Ada' });
  assert.equal(read().displayName, 'Ada');
});

test('requireRelay rejects missing settings', () => {
  assert.throws(() => requireRelay({ relayUrl: '', relaySecret: '' }), /relayUrl/);
  assert.throws(() => requireRelay({ relayUrl: 'r:1', relaySecret: '' }), /relaySecret/);
  assert.deepEqual(requireRelay({ relayUrl: 'r:1', relaySecret: 's' }), { relayUrl: 'r:1', relaySecret: 's' });
});

test('relay addresses parse and invalid forms are rejected', () => {
  assert.deepEqual(parseRelayAddress('example.com:8787'), { host: 'example.com', port: 8787 });
  assert.deepEqual(parseRelayAddress('127.0.0.1:1'), { host: '127.0.0.1', port: 1 });
  for (const value of ['', 'nope', 'host:0', 'host:99999', 'host:abc', ':8787']) {
    assert.throws(() => parseRelayAddress(value), /host:port|out of range/);
  }
});
