const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { FollowController } = require('../src/presence/follow');

test('force-follow opens the target and centers the cursor', async () => {
  vscode._reset();
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'codegroups-follow-'));
  await fs.writeFile(path.join(base, 'a.js'), 'line1\nline2\nline3', 'utf8');
  const notices = [];
  const follow = new FollowController({
    resolveUri: (relative) => vscode.Uri.file(path.join(base, relative)),
    onNotice: (message) => notices.push(message)
  });
  await follow.apply({ active: true, path: 'a.js', selection: { anchor: 1, active: 1 } });
  assert.equal(follow.state.active, true);
  assert.ok(vscode.window.activeTextEditor);
  assert.equal(vscode.window.activeTextEditor.document.getText().startsWith('line1'), true);

  follow.release();
  assert.equal(follow.state.active, false);
  follow.dispose();
  await fs.rm(base, { recursive: true, force: true });
});

test('force-follow releases with a notice when the target is missing', async () => {
  vscode._reset();
  const notices = [];
  const follow = new FollowController({
    resolveUri: (relative) => vscode.Uri.file(path.join(os.tmpdir(), 'codegroups-missing', relative)),
    onNotice: (message) => notices.push(message)
  });
  await follow.apply({ active: true, path: 'missing.js', selection: { anchor: 0, active: 0 } });
  assert.equal(follow.state.active, false);
  assert.equal(follow.state.reason, 'missing');
  assert.equal(notices.length, 1);
  follow.dispose();
});
