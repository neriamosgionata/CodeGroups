const fsp = require('node:fs/promises');
const { constants: fsConstants } = require('node:fs');
const path = require('node:path');
const { isGuestWritable, isInside, normalizeRelative } = require('../util/paths');

const READ_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
const HEAD_BYTES = 8192;

class FileError extends Error {
  constructor(message, code = 'unknown') {
    super(message);
    this.name = 'FileError';
    this.code = code;
  }
}

function resolve(rootUri, relative) {
  const rel = normalizeRelative(relative);
  return { rel, abs: path.join(rootUri.fsPath, ...rel.split('/')) };
}

async function contained(rootUri, relative) {
  const { rel, abs } = resolve(rootUri, relative);
  const realRoot = await fsp.realpath(rootUri.fsPath);
  let realTarget;
  try {
    realTarget = await fsp.realpath(abs);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new FileError('File not found.', 'not-found');
    }
    throw new FileError(`Could not resolve the path: ${error.message}`, error.code);
  }
  if (!isInside(realRoot, realTarget)) {
    throw new FileError('Path escapes the workspace root.', 'escapes-root');
  }
  return { rel, abs: realTarget };
}

function readError(error) {
  if (error instanceof FileError) {
    return error;
  }
  if (error && (error.code === 'ELOOP' || error.code === 'EMLINK')) {
    return new FileError('Path is a symlink.', 'symlink');
  }
  if (error && error.code === 'ENOENT') {
    return new FileError('File not found.', 'not-found');
  }
  return new FileError(`Could not read the file: ${error.message}`, error.code);
}

async function openForRead(abs) {
  try {
    return await fsp.open(abs, READ_FLAGS);
  } catch (error) {
    throw readError(error);
  }
}

async function readBytes(rootUri, relative) {
  const { abs } = await contained(rootUri, relative);
  let handle;
  try {
    handle = await openForRead(abs);
    return await handle.readFile();
  } catch (error) {
    throw readError(error);
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readHead(rootUri, relative, maxBytes = HEAD_BYTES) {
  const { abs } = await contained(rootUri, relative);
  let handle;
  try {
    handle = await openForRead(abs);
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } catch (error) {
    throw readError(error);
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function list(rootUri, relative) {
  const target = relative && relative !== '.'
    ? await contained(rootUri, relative)
    : { abs: await fsp.realpath(rootUri.fsPath) };
  const entries = await fsp.readdir(target.abs, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    let kind = 'file';
    if (entry.isDirectory()) {
      kind = 'directory';
    } else if (entry.isSymbolicLink()) {
      kind = 'symlink';
    }
    result.push({ name: entry.name, kind });
  }
  return result;
}

async function stat(rootUri, relative) {
  const abs = relative && relative !== '.'
    ? (await contained(rootUri, relative)).abs
    : await fsp.realpath(rootUri.fsPath);
  const info = await fsp.stat(abs);
  const kind = info.isDirectory() ? 'directory' : 'file';
  return { kind, size: info.size, mtime: Math.floor(info.mtimeMs) };
}

async function ensureWritable(relative) {
  if (!isGuestWritable(relative)) {
    throw new FileError('This file cannot be written by a guest.', 'not-writable');
  }
}

async function saveThroughDocument(document) {
  if (!document.isDirty) {
    return true;
  }
  return document.save();
}

module.exports = {
  contained,
  ensureWritable,
  HEAD_BYTES,
  list,
  readBytes,
  readHead,
  saveThroughDocument,
  stat
};
