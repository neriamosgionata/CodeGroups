const fsp = require('node:fs/promises');
const path = require('node:path');
const { isGuestWritable, isInside, normalizeRelative } = require('../util/paths');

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

async function readBytes(rootUri, relative) {
  const { abs } = await contained(rootUri, relative);
  const flags = require('node:fs').constants.O_RDONLY | (require('node:fs').constants.O_NOFOLLOW || 0);
  let handle;
  try {
    handle = await fsp.open(abs, flags);
    return await handle.readFile();
  } catch (error) {
    if (error && (error.code === 'ELOOP' || error.code === 'EMLINK')) {
      throw new FileError('Path is a symlink.', 'symlink');
    }
    if (error && error.code === 'ENOENT') {
      throw new FileError('File not found.', 'not-found');
    }
    throw new FileError(`Could not read the file: ${error.message}`, error.code);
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
  FileError,
  contained,
  ensureWritable,
  list,
  readBytes,
  resolve,
  saveThroughDocument,
  stat
};
