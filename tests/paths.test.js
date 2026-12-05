const test = require('node:test');
const assert = require('node:assert/strict');
const { PathError, isGuestWritable, isInside, joinRelative, normalizeRelative } = require('../src/util/paths');

test('normal paths are accepted and normalized', () => {
  assert.equal(normalizeRelative('src/app.js'), 'src/app.js');
  assert.equal(normalizeRelative('./src//app.js'), 'src/app.js');
  assert.equal(normalizeRelative('src\\app.js'), 'src/app.js');
  assert.equal(joinRelative('src', 'app.js'), 'src/app.js');
});

test('escapes are rejected', () => {
  for (const value of ['../secret', 'src/../../secret', '/etc/passwd', 'C:\\Windows', '\\\\server\\share', 'a\0b', '']) {
    assert.throws(() => normalizeRelative(value), PathError);
  }
});

test('containment compares path segments, not string prefixes', () => {
  assert.equal(isInside('/workspace', '/workspace/src/app.js'), true);
  assert.equal(isInside('/workspace', '/workspace-evil/app.js'), false);
  assert.equal(isInside('/workspace', '/workspace'), true);
  assert.equal(isInside('/workspace', '/workspacex'), false);
});

test('execution-bearing metadata is not guest-writable', () => {
  assert.equal(isGuestWritable('.GIT/config'), false);
  assert.equal(isGuestWritable('.git/config'), false);
  assert.equal(isGuestWritable('sub/.git/hooks/pre-commit'), false);
  assert.equal(isGuestWritable('.git/hooks/pre-commit'), false);
  assert.equal(isGuestWritable('.vscode/tasks.json'), false);
  assert.equal(isGuestWritable('.vscode/launch.json'), false);
  assert.equal(isGuestWritable('src/app.js'), true);
  assert.equal(isGuestWritable('.env'), true);
});
