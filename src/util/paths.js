class PathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathError';
  }
}

function normalizeRelative(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 4096) {
    throw new PathError('Path is invalid.');
  }
  if (input.includes('\0')) {
    throw new PathError('Path contains a null byte.');
  }
  const text = input.replace(/\\/g, '/');
  if (text.startsWith('/') || /^[A-Za-z]:/.test(text) || text.startsWith('//')) {
    throw new PathError('Absolute paths are not allowed.');
  }
  const parts = [];
  for (const part of text.split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part === '..') {
      throw new PathError('Parent segments are not allowed.');
    }
    parts.push(part);
  }
  if (parts.length === 0) {
    throw new PathError('Path is empty.');
  }
  return parts.join('/');
}

function segments(value) {
  return String(value).split('/').filter(Boolean);
}

function isInside(root, target, { caseInsensitive = false } = {}) {
  const left = segments(root);
  const right = segments(target);
  if (left.length === 0 || right.length < left.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    const a = caseInsensitive ? left[index].toLowerCase() : left[index];
    const b = caseInsensitive ? right[index].toLowerCase() : right[index];
    if (a !== b) {
      return false;
    }
  }
  return true;
}

function isGuestWritable(relative) {
  const path = normalizeRelative(relative).toLowerCase();
  if (path.split('/').includes('.git')) {
    return false;
  }
  if (path.endsWith('.vscode/tasks.json') || path.endsWith('.vscode/launch.json')) {
    return false;
  }
  return true;
}

function joinRelative(...parts) {
  const joined = parts
    .filter((part) => part !== undefined && part !== null && part !== '')
    .map((part) => String(part).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return normalizeRelative(joined);
}

module.exports = { PathError, isGuestWritable, isInside, joinRelative, normalizeRelative, segments };
