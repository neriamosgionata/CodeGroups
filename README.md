# CodeGroups

Shared editing for a small group of friends, with no third-party packages and no
hosted collaboration service.

One person hosts a workspace. Guests join through a small relay that the group
runs on a machine with a public address. Guests see the host's project as a
virtual workspace, edit it live with the host, and can be pulled onto the host's
editor when the host turns on force-follow.

## Requirements

- VS Code desktop, version 1.90 or newer.
- Node.js 20 or newer to run the relay.
- A machine with a public address (a VPS or an always-on server) for the relay.

## Install into VS Code

```bash
./scripts/install-vscode.sh                 # build a VSIX and install it
./scripts/install-vscode.sh --package-only  # build ./codegroups.vsix only
./scripts/install-vscode.sh --uninstall     # remove the extension
```

The script detects `code`, `code-insiders`, or `codium`; set `VSCODE_CLI` to
use a specific binary. Reload VS Code after installing. The relay still runs
separately, as described below.

## Run the relay

```bash
bun relay/server.js --port 8787
```

The relay prints a secret on first start. Keep it; it is the value participants
put in `codegroups.relaySecret`. Set it explicitly with `--secret <value>` to
keep it stable across restarts.

## Start a session

1. Configure `codegroups.relayUrl` and `codegroups.relaySecret`.
2. Run **CodeGroups: Start Session**. A session panel opens beside the editor
   showing the starting status and, once live, the host controls: copy invite,
   toggle force-follow, and end the session.
3. The invite is copied to the clipboard.

## Join a session

1. Run **CodeGroups: Join Session** and paste the invite.
2. CodeGroups opens a new window with the host's workspace. A session panel in
   that window shows the joining status and, once connected, a leave action.

The session panel lists everyone in the session and the file each person is
viewing or editing. Join and leave notices also appear as notifications.

## Development

```bash
bun test tests/              # run the suite
bun test tests/ --coverage   # line coverage report
bun relay/server.js --port 8787
```

The tests cover framing, crypto, invites, the relay and its limits, client
reconnect, the sync engine, path containment, the workspace provider, presence,
follow behavior, and an end-to-end host/guest edit and save over a loopback
relay.

## Known limits

- The guest workspace is virtual: cross-file language features, Git, terminals,
  tasks, and debuggers do not operate on it. Search may be slow or unavailable.
- Exact scroll position is not shared; force-follow centers the host's cursor.
- Remote edits share the local undo stack, so undo can revert a peer's change.
- Disconnecting blocks saving and syncing, but an open editor can still accept
  local keystrokes; the reconnect snapshot is authoritative.
- Files over the frame limit are transferred in chunks, but very large files
  still consume memory on both sides.
