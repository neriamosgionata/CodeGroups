const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { Session } = require('../src/session/session');
const { COLORS } = require('../src/session/roster');
const { SessionPanel } = require('../src/ui/sessionPanel');

test.beforeEach(() => vscode._reset());

function hostSession() {
  const session = new Session({});
  session.role = 'host';
  session.room = 'room-123';
  session.inviteText = 'codegroups://join/abc';
  session.followActive = false;
  return session;
}

test('a host session opens the panel with a starting state and host controls', () => {
  const session = hostSession();
  const controls = new SessionPanel(session);
  assert.equal(vscode._webviewPanels.length, 0);

  session.setState('joining', 'Connecting to the relay');
  assert.equal(vscode._webviewPanels.length, 1);
  const panel = vscode._webviewPanels[0];
  assert.equal(panel.title, 'CodeGroups Session');
  assert.equal(panel.showOptions.viewColumn, vscode.ViewColumn.Beside);
  assert.equal(panel.showOptions.preserveFocus, true);
  assert.match(panel.webview.html, /Starting session/);
  assert.match(panel.webview.html, /data-command="copyInvite" disabled/);
  assert.match(panel.webview.html, /data-command="toggleFollow"[^>]* disabled/);

  session.setState('hosting', 'Room room-123');
  assert.match(panel.webview.html, /Hosting session/);
  assert.match(panel.webview.html, /Room <code>room-123<\/code>/);
  assert.match(panel.webview.html, /Copy invite/);
  assert.match(panel.webview.html, /Force-follow: Off/);
  assert.match(panel.webview.html, /End session/);

  session.followActive = true;
  session.setState('hosting', 'Room room-123');
  assert.match(panel.webview.html, /Force-follow: On/);
  assert.match(panel.webview.html, /aria-pressed="true"/);

  session.setState('idle');
  assert.equal(panel.disposed, true);
  controls.dispose();
});

test('a guest session shows joining, connected, and offline status with leave', () => {
  const session = new Session({});
  session.role = 'guest';
  session.room = 'room-9';
  session.inviteText = 'codegroups://join/abc';
  const controls = new SessionPanel(session);

  session.setState('joining');
  assert.equal(vscode._webviewPanels.length, 1);
  const panel = vscode._webviewPanels[0];
  assert.match(panel.webview.html, /Joining session/);
  assert.match(panel.webview.html, /Leave session/);
  assert.doesNotMatch(panel.webview.html, /Force-follow/);
  assert.doesNotMatch(panel.webview.html, /End session/);

  session.setState('connected');
  assert.match(panel.webview.html, /Connected to session/);

  session.setState('offline');
  assert.match(panel.webview.html, /Session offline/);
  assert.match(panel.webview.html, /Saving is paused/);

  session.setState('idle');
  assert.equal(panel.disposed, true);
  controls.dispose();
});

test('closing the panel during a session does not reopen until controls are shown again', () => {
  const session = hostSession();
  const controls = new SessionPanel(session);
  session.setState('joining');
  const first = vscode._webviewPanels[0];
  first.dispose();

  session.setState('hosting');
  assert.equal(vscode._webviewPanels.length, 1);

  controls.show();
  assert.equal(vscode._webviewPanels.length, 2);
  assert.match(vscode._webviewPanels[1].webview.html, /Hosting session/);
  controls.dispose();
});

test('the panel lists who joined and which file they are viewing or editing', () => {
  const session = hostSession();
  const controls = new SessionPanel(session);
  session.participants = [
    { id: 'host', name: '<Host>', color: COLORS[0], self: true, path: 'src/a.js', editing: false },
    { id: 'g1', name: 'Alex', color: COLORS[1], self: false, path: 'src/b.js', editing: true },
    { id: 'g2', name: 'Sam', color: COLORS[2], self: false, path: null, editing: false }
  ];
  session.setState('hosting');
  const html = vscode._webviewPanels[0].webview.html;
  assert.match(html, /3 people in session/);
  assert.match(html, /&lt;Host&gt;/);
  assert.doesNotMatch(html, /<Host>/);
  assert.match(html, /Viewing <code>src\/a\.js<\/code>/);
  assert.match(html, /class="person editing"/);
  assert.match(html, /Editing <code>src\/b\.js<\/code>/);
  assert.match(html, /Sam[\s\S]*No file open/);
  controls.dispose();
});

test('the idle panel offers start and join', () => {
  const session = new Session({});
  const controls = new SessionPanel(session);
  controls.show();
  assert.equal(vscode._webviewPanels.length, 1);
  const html = vscode._webviewPanels[0].webview.html;
  assert.match(html, /No active session/);
  assert.match(html, /data-command="start"/);
  assert.match(html, /data-command="join"/);
  controls.dispose();
});

test('panel buttons dispatch their commands', async () => {
  const calls = [];
  for (const [command, label] of [
    ['codegroups.copyInvite', 'copyInvite'],
    ['codegroups.forceFollow', 'forceFollow'],
    ['codegroups.leave', 'leave'],
    ['codegroups.start', 'start'],
    ['codegroups.join', 'join']
  ]) {
    vscode.commands.registerCommand(command, () => calls.push(label));
  }
  const session = hostSession();
  const controls = new SessionPanel(session);
  session.setState('hosting');
  const webview = vscode._webviewPanels[0].webview;

  await webview._emitMessage({ type: 'command', command: 'copyInvite' });
  await webview._emitMessage({ type: 'command', command: 'toggleFollow' });
  await webview._emitMessage({ type: 'command', command: 'leave' });
  await webview._emitMessage({ type: 'command', command: 'unknown' });
  await webview._emitMessage({ type: 'other', command: 'start' });

  assert.deepEqual(calls, ['copyInvite', 'forceFollow', 'leave']);
  controls.dispose();
});
