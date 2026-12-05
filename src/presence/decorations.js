const vscode = require('vscode');

function colorWithAlpha(color, alpha) {
  const hex = color.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

class PresenceDecorations {
  constructor() {
    this.types = new Map();
  }

  typeFor(color) {
    if (!this.types.has(color)) {
      this.types.set(color, vscode.window.createTextEditorDecorationType({
        borderColor: color,
        borderStyle: 'solid',
        borderWidth: '1px',
        backgroundColor: colorWithAlpha(color, 0.18),
        overviewRulerColor: color,
        overviewRulerLane: vscode.OverviewRulerLane.Center
      }));
    }
    return this.types.get(color);
  }

  render(editor, path, presences, roster) {
    if (!editor) {
      return;
    }
    this.clear(editor);
    const byColor = new Map();
    for (const presence of presences) {
      if (presence.path !== path) {
        continue;
      }
      const participant = roster.find((entry) => entry.id === presence.from);
      if (!participant) {
        continue;
      }
      const line = Math.max(0, Math.min(presence.anchor, editor.document.lineCount - 1));
      const length = editor.document.lineAt(line).text.length;
      const column = Math.min(presence.activeCharacter || 0, Math.max(0, length - 1));
      const range = new vscode.Range(line, column, line, Math.min(column + 1, Math.max(1, length)));
      const options = {
        before: {
          contentText: participant.name,
          color: participant.color,
          backgroundColor: colorWithAlpha(participant.color, 0.9),
          margin: '0 0 0 6px'
        }
      };
      if (!byColor.has(participant.color)) {
        byColor.set(participant.color, []);
      }
      byColor.get(participant.color).push({ range, hoverMessage: participant.name, ...options });
    }
    for (const [color, decorations] of byColor) {
      editor.setDecorations(this.typeFor(color), decorations);
    }
  }

  clear(editor) {
    if (!editor) {
      return;
    }
    for (const type of this.types.values()) {
      editor.setDecorations(type, []);
    }
  }

  dispose() {
    for (const type of this.types.values()) {
      type.dispose();
    }
    this.types.clear();
  }
}

module.exports = { PresenceDecorations };
