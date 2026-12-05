const test = require('node:test');
const assert = require('node:assert/strict');
const { installVscodeMock } = require('./helpers/vscode');

const vscode = installVscodeMock();
const { PresenceDecorations } = require('../src/presence/decorations');

function makeEditor(text = 'line one') {
  const editor = {
    document: {
      uri: vscode.Uri.parse('codegroups://room/a.js'),
      getText: () => text,
      lineAt: () => ({ text }),
      lineCount: 1
    },
    decorations: new Map(),
    setDecorations(type, values) {
      editor.decorations.set(type.key, values);
    }
  };
  return editor;
}

test('a remote cursor becomes a one-character decoration with a label', () => {
  vscode._reset();
  const decorations = new PresenceDecorations();
  const editor = makeEditor();
  decorations.render(editor, 'a.js', [
    { from: 'g1', path: 'a.js', anchor: 0, active: 0, activeCharacter: 2 }
  ], [{ id: 'g1', name: 'Alex', color: '#61afef' }]);
  const values = [...editor.decorations.values()].flat();
  assert.equal(values.length, 1);
  assert.equal(values[0].range.start.character, 2);
  assert.equal(values[0].before.contentText, 'Alex');
  decorations.dispose();
});

test('rendering clears decorations for participants that are gone', () => {
  vscode._reset();
  const decorations = new PresenceDecorations();
  const editor = makeEditor();
  decorations.render(editor, 'a.js', [
    { from: 'g1', path: 'a.js', anchor: 0, active: 0, activeCharacter: 0 }
  ], [{ id: 'g1', name: 'Alex', color: '#61afef' }]);
  assert.equal([...editor.decorations.values()].flat().length, 1);
  decorations.render(editor, 'a.js', [], []);
  assert.equal([...editor.decorations.values()].flat().length, 0);
  decorations.dispose();
});
