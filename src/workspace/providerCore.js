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

function readChunk(buffer, offset, size = CHUNK_BYTES) {
  const start = Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const step = Number.isInteger(size) && size > 0 ? size : CHUNK_BYTES;
  const end = Math.min(buffer.length, start + step);
  return {
    data: buffer.subarray(start, end).toString('base64'),
    next: end < buffer.length ? end : null
  };
}

module.exports = { CHUNK_BYTES, ProviderError, pathFor, readChunk, uriFor };
