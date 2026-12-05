const os = require('node:os');

const DEFAULTS = {
  relayUrl: '',
  relaySecret: '',
  displayName: ''
};

function read() {
  const vscode = require('vscode');
  const cfg = vscode.workspace.getConfiguration('codegroups');
  const relayUrl = String(cfg.get('relayUrl') || '').trim();
  const relaySecret = String(cfg.get('relaySecret') || '').trim();
  const configuredName = String(cfg.get('displayName') || '').trim();
  const displayName = configuredName || os.userInfo().username;
  return { ...DEFAULTS, relayUrl, relaySecret, displayName };
}

function requireRelay(config) {
  if (!config.relayUrl) {
    throw new Error('Set codegroups.relayUrl first, for example relay.example.net:8787.');
  }
  if (!config.relaySecret) {
    throw new Error('Set codegroups.relaySecret to the secret printed by the relay.');
  }
  return config;
}

function parseRelayAddress(value) {
  const text = String(value || '').trim();
  const match = /^(.+):(\d{1,5})$/.exec(text);
  if (!match) {
    throw new Error('Relay address must be host:port.');
  }
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Relay port is out of range.');
  }
  return { host: match[1], port };
}

module.exports = { DEFAULTS, read, requireRelay, parseRelayAddress };
