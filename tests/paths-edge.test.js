const test = require('node:test');
const assert = require('node:assert/strict');
const { PathError, isGuestWritable, isInside, joinRelative, normalizeRelative } = require('../src/util/paths');

test('separators and dot segments normalize predictably', () => {
  assert.equal(normalizeRelative('a//b/./c'), 'a/b/c');
  assert.equal(normalizeRelative('./a'), 'a');
  assert.equal(normalizeRelative('a/.//b'), 'a/b');
});

test('every escape form is rejected', () => {
  for (const value of ['..', 'a/../b', 'a/..', 'a/../../b', '/a', 'C:/a', 'C:\\a', '\\\\server\\share', 'a\0b', '', '.', './.']) {
    assert.throws(() => normalizeRelative(value), PathError, value);
  }
});

test('containment can compare case-insensitively', () => {
  assert.equal(isInside('/Workspace', '/workspace/src/a.js', { caseInsensitive: true }), true);
  assert.equal(isInside('/Workspace', '/workspace/src/a.js'), false);
  assert.equal(isInside('/', '/a'), false);
  assert.equal(isInside('/a/b', '/a'), false);
});

test('joinRelative rejects an empty result', () => {
  assert.throws(() => joinRelative('', ''), PathError);
  assert.equal(joinRelative('/src/', '/app.js'), 'src/app.js');
});

test('write guards cover nested and case variants', () => {
  assert.equal(isGuestWritable('.GIT/hooks/pre-commit'), false);
  assert.equal(isGuestWritable('packages/app/.git/config'), false);
  assert.equal(isGuestWritable('sub/.vscode/tasks.json'), false);
  assert.equal(isGuestWritable('.gitignore'), true);
  assert.equal(isGuestWritable('src/.gitignore'), true);
});
