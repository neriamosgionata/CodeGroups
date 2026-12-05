const { normalizeRelative } = require('../util/paths');

const CHUNK_BYTES = 64 * 1024;

class ProviderError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderError';
  }
}

function uriFor(room, relative) {
  const path = normalizeRelative(relative);
  return { scheme: 'codegroups', authority: room, path: `/${path}` };
}

function pathFor(uri) {
  if (!uri || uri.scheme !== 'codegroups') {
    throw new ProviderError('Not a CodeGroups resource.');
  }
  return normalizeRelative(String(uri.path || '').replace(/^\/+/, ''));
}

function chunkBuffer(buffer, size = CHUNK_BYTES) {
  const chunks = [];
  for (let offset = 0; offset < buffer.length; offset += size) {
    chunks.push(buffer.subarray(offset, offset + size).toString('base64'));
  }
  return chunks;
}

function assembleChunks(chunks) {
  return Buffer.concat(chunks.map((chunk) => Buffer.from(String(chunk), 'base64')));
}

function readPayload(buffer, version) {
  return { data: chunkBuffer(buffer), version };
}

function decodeRead(payload) {
  if (!payload || !Array.isArray(payload.data) || !Number.isInteger(payload.version)) {
    throw new ProviderError('Read response is invalid.');
  }
  return { bytes: assembleChunks(payload.data), version: payload.version };
}

function encodeSave(relative) {
  return { path: normalizeRelative(relative) };
}

module.exports = {
  CHUNK_BYTES,
  ProviderError,
  assembleChunks,
  chunkBuffer,
  decodeRead,
  encodeSave,
  pathFor,
  readPayload,
  uriFor
};
