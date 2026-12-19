const vscode = require('vscode');
const crypto = require('node:crypto');
const { COLORS } = require('../session/roster');

const COMMANDS = {
  copyInvite: 'codegroups.copyInvite',
  toggleFollow: 'codegroups.forceFollow',
  leave: 'codegroups.leave',
  start: 'codegroups.start',
  join: 'codegroups.join'
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char]);
}

function describe(state) {
  if (!state.active) {
    return {
      tone: 'idle',
      title: 'No active session',
      subtitle: 'Start or join a session to collaborate.'
    };
  }
  if (state.role === 'host') {
    if (state.state === 'joining') {
      return {
        tone: 'starting',
        title: 'Starting session…',
        subtitle: 'Connecting to the relay. Your workspace is not shared yet.'
      };
    }
    if (state.state === 'offline') {
      return {
        tone: 'offline',
        title: 'Session paused',
        subtitle: 'The relay connection dropped. Guests cannot sync until it reconnects.'
      };
    }
    return {
      tone: 'active',
      title: 'Hosting session',
      subtitle: 'Guests can join with your invite.'
    };
  }
  if (state.state === 'joining') {
    return {
      tone: 'starting',
      title: 'Joining session…',
      subtitle: 'Connecting to the host and loading the shared workspace.'
    };
  }
  if (state.state === 'connected') {
    return {
      tone: 'active',
      title: 'Connected to session',
      subtitle: "You are editing the host's workspace live."
    };
  }
  if (state.state === 'offline') {
    return {
      tone: 'offline',
      title: 'Session offline',
      subtitle: 'The connection dropped. Saving is paused until it reconnects.'
    };
  }
  return {
    tone: 'starting',
    title: 'Starting session…',
    subtitle: 'Connecting…'
  };
}

function renderActions(state) {
  if (!state.active) {
    return '<button data-command="start">Start session</button>'
      + '<button class="secondary" data-command="join">Join session</button>';
  }
  if (state.role === 'host') {
    const starting = state.state === 'joining';
    const followActive = Boolean(state.followActive);
    const copyDisabled = !state.invite || starting ? ' disabled' : '';
    const followDisabled = starting ? ' disabled' : '';
    const followClass = followActive ? 'secondary active' : 'secondary';
    return `<button data-command="copyInvite"${copyDisabled}>Copy invite</button>`
      + `<button class="${followClass}" data-command="toggleFollow"${followDisabled} aria-pressed="${followActive}">`
      + `Force-follow: ${followActive ? 'On' : 'Off'}</button>`
      + '<button class="danger" data-command="leave">End session</button>';
  }
  return '<button class="danger" data-command="leave">Leave session</button>';
}

function colorClass(color) {
  const index = COLORS.indexOf(color);
  return index >= 0 ? ` color-${index}` : '';
}

function renderParticipants(state) {
  if (!state.active) {
    return '';
  }
  const participants = Array.isArray(state.participants) ? state.participants : [];
  if (participants.length === 0) {
    return '';
  }
  const rows = participants.map((participant) => {
    const activity = participant.editing ? 'Editing' : participant.path ? 'Viewing' : 'No file open';
    const path = participant.path ? ` <code>${escapeHtml(participant.path)}</code>` : '';
    const self = participant.self ? ' <span class="you">you</span>' : '';
    const editingClass = participant.editing ? ' editing' : '';
    return `<li class="person${editingClass}">`
      + `<span class="swatch${colorClass(participant.color)}" aria-hidden="true"></span>`
      + `<span class="name">${escapeHtml(participant.name)}${self}</span>`
      + `<span class="activity">${activity}${path}</span>`
      + '</li>';
  }).join('');
  const count = participants.length;
  return `<section class="people" aria-label="Session participants">
    <h2>${count} ${count === 1 ? 'person' : 'people'} in session</h2>
    <ul>${rows}</ul>
  </section>`;
}

function renderHtml(state) {
  const status = describe(state);
  const nonce = crypto.randomBytes(16).toString('base64');
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  const room = state.active && state.room
    ? `<p class="room">Room <code>${escapeHtml(state.room)}</code></p>`
    : '';
  const swatches = COLORS.map((color, index) => `.color-${index} { background: ${color}; }`).join('\n    ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style nonce="${nonce}">
    body {
      margin: 0;
      padding: 16px;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 16px;
      border: 1px solid var(--vscode-panel-border);
      border-left: 4px solid var(--vscode-focusBorder);
      border-radius: 6px;
      background: var(--vscode-sideBar-background);
    }
    .status { display: flex; align-items: flex-start; gap: 12px; min-width: 220px; }
    .dot {
      width: 12px;
      height: 12px;
      margin-top: 4px;
      border-radius: 50%;
      flex: none;
      background: var(--vscode-descriptionForeground);
    }
    .dot.starting {
      background: var(--vscode-charts-yellow, #cca700);
      animation: pulse 0.9s ease-in-out infinite alternate;
    }
    .dot.active { background: var(--vscode-charts-green, #3fb950); }
    .dot.offline { background: var(--vscode-errorForeground, #f14c4c); }
    @keyframes pulse { from { opacity: 0.35; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .dot.starting { animation: none; } }
    h1 { margin: 0 0 4px; font-size: 1.2em; }
    p { margin: 0; color: var(--vscode-descriptionForeground); }
    .room { margin-top: 6px; }
    code {
      color: var(--vscode-textPreformat-foreground);
      background: var(--vscode-textCodeBlock-background);
      padding: 1px 4px;
      border-radius: 3px;
    }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    button {
      border: 1px solid transparent;
      border-radius: 2px;
      padding: 6px 12px;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
      cursor: pointer;
    }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
    button.secondary {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-button-secondaryBackground);
    }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    button.active { outline: 2px solid var(--vscode-focusBorder); }
    button.danger {
      color: var(--vscode-button-secondaryForeground);
      background: var(--vscode-inputValidation-errorBackground, #5a1d1d);
    }
    button:disabled { opacity: 0.5; cursor: default; }
    .people {
      margin-top: 12px;
      padding: 12px 16px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 6px;
      background: var(--vscode-sideBar-background);
    }
    .people h2 { margin: 0 0 8px; font-size: 1em; font-weight: 600; }
    .people ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .person { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
    .swatch {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex: none;
      background: var(--vscode-descriptionForeground);
    }
    .name { font-weight: 600; }
    .you {
      padding: 0 5px;
      border-radius: 8px;
      font-size: 0.85em;
      font-weight: 400;
      color: var(--vscode-badge-foreground);
      background: var(--vscode-badge-background);
    }
    .activity { color: var(--vscode-descriptionForeground); }
    .person.editing .activity { color: var(--vscode-foreground); font-weight: 600; }
    ${swatches}
  </style>
</head>
<body>
  <main class="bar" role="status" aria-live="polite">
    <div class="status">
      <span class="dot ${status.tone}" aria-hidden="true"></span>
      <div>
        <h1>${escapeHtml(status.title)}</h1>
        <p>${escapeHtml(status.subtitle)}</p>
        ${room}
      </div>
    </div>
    <div class="actions">
      ${renderActions(state)}
    </div>
  </main>
  ${renderParticipants(state)}
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    for (const button of document.querySelectorAll('button[data-command]')) {
      button.addEventListener('click', () => {
        vscode.postMessage({ type: 'command', command: button.dataset.command });
      });
    }
  </script>
</body>
</html>`;
}

class SessionPanel {
  constructor(session) {
    this.session = session;
    this.panel = null;
    this.panelDisposables = [];
    this.lastActive = session.state !== 'idle';
    this.subscription = session.onChange(() => this.sync());
  }

  sync() {
    const active = this.session.state !== 'idle';
    if (active && !this.lastActive) {
      this.show();
    } else if (active) {
      this.render();
    }
    if (!active) {
      this.close();
    }
    this.lastActive = active;
  }

  show() {
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(
        'codegroups.session',
        'CodeGroups Session',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: false }
      );
      this.panel = panel;
      this.panelDisposables.push(
        panel.onDidDispose(() => {
          if (this.panel === panel) {
            this.panel = null;
          }
          this.disposePanelBindings();
        }),
        panel.webview.onDidReceiveMessage((message) => this.onMessage(message))
      );
    } else {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
    }
    this.render();
  }

  close() {
    const panel = this.panel;
    if (!panel) {
      return;
    }
    this.panel = null;
    this.disposePanelBindings();
    panel.dispose();
  }

  disposePanelBindings() {
    for (const disposable of this.panelDisposables.splice(0)) {
      disposable.dispose?.();
    }
  }

  render() {
    if (!this.panel) {
      return;
    }
    this.panel.webview.html = renderHtml(this.session.viewState());
  }

  async onMessage(message) {
    if (!message || message.type !== 'command') {
      return;
    }
    const command = COMMANDS[message.command];
    if (!command) {
      return;
    }
    try {
      await vscode.commands.executeCommand(command);
    } catch {
      // Command handlers surface their own error notifications.
    }
  }

  dispose() {
    this.subscription?.dispose();
    this.close();
  }
}

module.exports = { SessionPanel };
