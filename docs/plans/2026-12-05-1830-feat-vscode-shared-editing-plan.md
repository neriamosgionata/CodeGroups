---
title: VS Code Shared Editing Session - Plan
type: feat
date: 2026-12-05
deepened: 2026-12-05
topic: vscode-shared-editing
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# VS Code Shared Editing Session - Plan

## Goal Capsule

- **Objective:** Two friends on separate home networks can open the same project in their own VS Code, edit the same files at the same time, and see each other working, without a local clone and without a third-party collaboration service.
- **Means:** A VS Code extension paired with a small relay the participants run on a machine with a public address (KTD1, KTD2).
- **Product authority:** The Product Contract owns behavior; this Planning Contract owns mechanism. Shared editing sessions only. Terminal, run/debug, port forwarding, voice/video, screen sharing, mesh networking, and local-clone synchronization are not active scope.
- **Execution profile:** One PR; nine implementation units.
- **Stop conditions:** Stop if a settled Product Contract decision is invalidated, or if the relay cannot be reached from both peers in the manual walkthrough.
- **Who finishes:** `ce-work` implements, verifies, and ships.

---

## Product Contract

### Summary

A VS Code extension that turns a host's workspace into a live, editable session for a small group of friends. Participants reach each other through a relay they operate themselves, edit the same files concurrently with visible presence, and the host can pull everyone's view onto their editor.

### Problem Frame

The two people this is for work from different homes, on separate networks, and want to touch the same code together in real time. The tools that already do this are hosted collaboration services tied to an account and a vendor. The fallbacks are screen sharing with one person driving, or trading snippets and branches, which loses the direct editing that makes pairing useful.

Home connections are usually behind carrier-grade NAT, so neither machine can accept a connection from the other. Solving reachability without a hosted service is the first constraint. The second is text: two people typing into one file need a single ordering everyone converges on, or characters are lost. The third is presence: each participant has to see where the others are and be able to follow the host, or the shared file is worse than separate ones.

### Key Decisions

- KD1. **Shared editing is the product; runtime sharing is not.** (session-settled: user-directed — chosen over shared runtime and the whole Code With Me surface: one plannable outcome that carries the hard protocol work.)
- KD2. **A self-hosted relay carries the session.** (session-settled: user-directed — chosen over direct-only and a full mesh VPN: home networks behind CGNAT cannot dial each other, and a mesh VPN is a separate per-OS product that still needs a public node.) Governs R1–R6.
- KD3. **Concurrent co-editing with the host as the single authority.** (session-settled: user-directed — chosen over one-driver-at-a-time, read-only follow, and save-time sync: simultaneous editing is the requested behavior, and the undo compromise was accepted.) Governs R11–R14.
- KD4. **The whole workspace, read and write, with no local clone.** (session-settled: user-directed — chosen over explicit file allowlists and read-only browsing: it matches the reference feature and needs no per-file sharing UI, at the cost of exposing everything under the root.) Governs R7–R10.
- KD5. **One host, a small group of guests.** (session-settled: user-directed — chosen over a strict pair: the user expects several friends in a session.) Governs R5.
- KD6. **The host can force attention.** (session-settled: user-directed — chosen over breakable explicit follow and no follow: presenting to the group is the intended flow.) Governs R13.
- KD7. **The relay is blind to content.** Participants encrypt file contents, edits, presence, and follow state among themselves; the relay forwards a stream it cannot decrypt. Governs R4.

```mermaid
flowchart TB
  H[Host extension<br/>owns workspace and document state] -->|outbound| R[Relay you operate<br/>public address, encrypted payloads]
  G1[Guest extension] -->|outbound| R
  G2[Guest extension] -->|outbound| R
  H -.->|end-to-end encrypted session| G1
  H -.->|end-to-end encrypted session| G2
```

### Actors

- A1. Host — owns the workspace, starts and ends the session, and controls force-follow.
- A2. Guest — joins with an invite, browses and edits the host's workspace, sees presence.
- A3. Relay operator — runs the relay and handles availability and connection metadata; may be the host or another participant.

### Key Flows

- F1. Start and share a session
  - **Trigger:** The host runs the start command with a workspace open.
  - **Actors:** A1, A3
  - **Steps:** The extension connects outbound to the configured relay and creates a session; the host copies the invite.
  - **Outcome:** The session is live with no inbound port or public address on the host.
  - **Covers:** R1, R2, R3, R6.
- F2. Join and mount the workspace
  - **Trigger:** A guest enters an invite.
  - **Actors:** A2, A1
  - **Steps:** The guest extension dials the relay, authenticates, and establishes an encrypted channel with the host; the host's workspace appears as a live workspace with current document state.
  - **Outcome:** The guest browses and edits the host's project without a clone.
  - **Covers:** R2, R4, R7, R9.
- F3. Concurrent edit with presence
  - **Trigger:** Two or more participants type in the same file.
  - **Actors:** A1, A2
  - **Steps:** Clients send edits; the host orders them and broadcasts the result; cursors and selections update.
  - **Outcome:** Every participant holds identical text with no accepted edit lost.
  - **Covers:** R11, R12, R14.
- F4. Force-follow
  - **Trigger:** The host activates force-follow.
  - **Actors:** A1, A2
  - **Steps:** The host's active file, cursor, and selection broadcast; each guest's editor opens them and centers the cursor in view; the host releases.
  - **Outcome:** Every guest sees the host's view for the duration of the hold.
  - **Covers:** R13, R14.
- F5. Disconnect and resync
  - **Trigger:** A guest's connection drops.
  - **Actors:** A2
  - **Steps:** The guest stops syncing and its saves are rejected; the connection is re-established; the guest receives current session state.
  - **Outcome:** Both sides stay consistent; no disconnected edits are merged.
  - **Covers:** R15.
- F6. End the session
  - **Trigger:** The host ends the session.
  - **Actors:** A1, A2
  - **Steps:** The relay closes the session and guests are disconnected and notified.
  - **Outcome:** No session survives the host.
  - **Covers:** R6.

### Requirements

#### Session and reachability

- R1. A host starts a session for the workspace folder open in their editor without inbound ports, router configuration, or a public address on the host machine.
- R2. A guest joins by entering an invite from the host that carries the relay address, the session identifier, and the access material needed to authenticate to the relay and establish the encrypted channel.
- R3. Session traffic flows through a relay the operator runs on a machine with a public address; host and guests only make outbound connections.
- R4. File contents, edits, presence, and follow state are encrypted between each guest and the host, and the relay forwards them without the ability to read them.
- R5. A session has exactly one host and up to eight guests editing at the same time.
- R6. Ending a session on the host disconnects every guest; no session outlives the host's participation.

#### Workspace access

- R7. A guest opens the host's workspace as a live workspace in their own editor without cloning it, and can browse and edit any file under the workspace root.
- R8. The workspace root is the authorization boundary; no path resolving outside it is readable or writable through the session.
- R9. Guests see the host's current document state, including unsaved changes, rather than the last saved file on disk.
- R10. A guest's save writes to the host's disk through that same live document state, so it cannot overwrite changes the host has not saved.

#### Concurrent editing and presence

- R11. When participants edit the same file at the same time, the host orders the changes and every participant converges on the same text with no accepted edit lost or duplicated.
- R12. Each participant appears in the others' editors as a labeled cursor and selection with a distinct color and display name.
- R13. The host can force every guest's editor onto the host's active file, cursor, and selection, centered in view, and hold it there until the host releases it.
- R14. Edits, presence, and follow state propagate while participants are connected, without a manual refresh.

#### Resilience

- R15. A guest whose connection drops stops syncing and cannot save; on reconnect it receives the current session state, and edits made while disconnected are not merged.
- R16. A host whose relay link drops keeps editing locally; guests stay disconnected until the host reconnects, and the session resyncs on reconnect.

### Acceptance Examples

- AE1. Concurrent typing converges
  - **Covers:** R5, R11.
  - **Given:** The host and two guests have the same file open.
  - **When:** All three type in different regions within the same second.
  - **Then:** All three end with identical text containing each accepted edit exactly once.
- AE2. Guest save preserves the host's unsaved work
  - **Covers:** R9, R10.
  - **Given:** The host has unsaved changes in a file.
  - **When:** A guest edits that file and saves.
  - **Then:** Both the guest's change and the host's unsaved change exist in the host's buffer and on disk.
- AE3. Path escape is refused
  - **Covers:** R8.
  - **Given:** A guest requests a path with `..` or a symlink that resolves outside the workspace root.
  - **When:** The request is handled.
  - **Then:** It is denied and nothing outside the root is read or written.
- AE4. Force-follow holds
  - **Covers:** R13.
  - **Given:** Guests are working in other files.
  - **When:** The host activates force-follow.
  - **Then:** Every guest's editor shows the host's file and cursor, centered in view; guest typing or scrolling does not break the hold; releasing restores free navigation.
- AE5. Relay cannot read the session
  - **Covers:** R4.
  - **Given:** The relay operator records all traffic.
  - **When:** A session transfers file contents and edits.
  - **Then:** The recording contains no readable file content and no key that decrypts it.
- AE6. Guest without a local copy
  - **Covers:** R7.
  - **Given:** A guest has never cloned the project.
  - **When:** They join a session.
  - **Then:** The host's workspace opens with files available and no clone is required.
- AE7. Disconnect leaves no partial edit
  - **Covers:** R15.
  - **Given:** A guest loses connectivity mid-edit.
  - **When:** The connection is restored.
  - **Then:** The guest's saves were rejected while disconnected, and it now shows the host's current state with no partial edit applied.

### Success Criteria

- Two people on separate home networks complete a session with only an invite exchange and no router changes.
- A scripted three-client test converges on identical text with zero lost or duplicated characters.
- A recorded relay stream yields no file content.
- Presence and force-follow work for a participant who was given no verbal instructions.
- A mid-session disconnect leaves both sides consistent after reconnect.

### Scope Boundaries

#### Deferred for later

- Shared terminal, run/debug, and forwarded ports.
- Read-only guest roles and per-file or per-folder sharing rules.
- Offline editing and merge on reconnect.
- More than one concurrent session per host.
- Accounts, session history, and invite management beyond a pasted invite.

#### Outside this product's identity

- A mesh VPN or virtual network adapter installed on participants' machines.
- Local-clone synchronization of the host's project.
- A relay service hosted by anyone other than the participants.
- Voice, video, and screen sharing.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan covers the shared editing session. The wider Code With Me surface is the current understanding, not a committed roadmap.

- Shared runtime sharing (terminal, run/debug, port forwarding)
  - Depends on the session and encrypted transport this plan builds.
  - Can proceed independently of the editing model once that transport exists.
  - Still to decide whether it is wanted at all.
- Mesh/VPN companion
  - Outside this plan and a separate product, with per-OS installation and admin rights.
- Local-clone sync
  - An alternative to the workspace mount that this plan does not pursue.

### Dependencies / Assumptions

- The relay operator has a machine with a public address and can keep a long-lived process running.
- Both peers can open an outbound connection to the relay.
- The extension runs in the desktop VS Code extension host with Node available; VS Code for the Web is out of scope.
- Editable virtual workspace folders are supported, and VS Code limits language features on virtual resources to single-file support.
- Git, terminals, tasks, and debuggers cannot operate on the guest's mounted workspace; guests read and edit existing file content only, including the host's unsaved buffer per R9.
- Remote edits are indistinguishable from local edits in the editor's undo stack, so undo can revert another participant's change.
- The relay operator is trusted for availability and metadata, not content.
- No third-party packages or hosted services are used; the VS Code API and the Node standard library are the platform.

### Outstanding Questions

None. The four items deferred to planning resolve in the Planning Contract: relay authentication is separated from the content secret in KTD2, deployment is one long-lived relay with rooms in KTD1, large files transfer in bounded frames under KTD4, and the invite is a pasteable `codegroups://` URI in KTD5.

### Sources / Research

- VS Code Virtual Workspaces guide, https://code.visualstudio.com/api/extension-guides/virtual-workspaces — establishes the mount model and its restrictions.
- VS Code API, `FileSystemProvider`, https://code.visualstudio.com/api/references/vscode-api#FileSystemProvider.
- LSP virtual-resource support, https://github.com/microsoft/language-server-protocol/issues/1264 — cross-file support for virtual resources is not available yet.
- VS Code issue #129969, https://github.com/microsoft/vscode/issues/129969 — an extension cannot reliably observe its own `applyEdit` changes; the boolean result is the contract.
- VS Code issue #114656, https://github.com/microsoft/vscode/issues/114656 — `WorkspaceEdit` is version-bound and `applyEdit` returns `false` on a concurrent change.
- Node.js `crypto` docs, https://nodejs.org/docs/latest-v22.x/api/crypto.html — HKDF, AES-256-GCM auth tags, `timingSafeEqual`.
- NIST SP 800-38D, https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf — GCM invocation limits and counter nonces.
- Behavioral baseline: JetBrains Code With Me and VS Code Live Share.
- Greenfield: this workspace had no codebase at brainstorm time.

---

## Planning Contract

**Product Contract preservation:** changed only by resolving the four `Deferred to Planning` questions into KTD1, KTD2, KTD4, and KTD5. No scope change.

### Key Technical Decisions

- KTD1. **One long-lived relay process with in-memory rooms, over raw TCP with length-prefixed frames.** A host registers a room; guests join by room and relay token; each host data frame names its recipient guest and the relay routes it there, while guest data goes only to the host. A room survives a host socket drop for a 30-second grace window and closes on expiry or explicit end. Rejected: one relay process per session (deployment churn for no isolation gain here), a hand-rolled WebSocket layer (no functional gain over length-prefixed frames). Governs R1, R2, R3, R6.
- KTD2. **Two independent secrets: a relay secret the operator configures and a content secret the relay never sees; per-connection directional AES-256-GCM keys derived with HKDF-SHA256.** Both are 32 random bytes from `crypto.randomBytes`; no passcode is accepted. The relay authenticates every connection with a challenge-response proof of its configured secret, which the invite carries out of band, so the secret is never sent in a relay-visible frame. Any holder of the invite can authenticate and race the host. The relay never receives the content secret. The first host for a room wins. Each connection derives host-to-guest and guest-to-host keys from the content secret and a transcript hash over the protocol version, session id, both nonces, and both role ids. The host encrypts a frame once per recipient, and the outer envelope names that recipient. The 96-bit nonce is a random 32-bit epoch plus a 64-bit counter, and the frame header is authenticated as AAD under a strict sequence check. Rejected: one shared secret (the relay could decrypt), sending the relay token in the clear, random per-frame nonces (nonce-reuse risk over a long connection), TLS terminated at the relay (the relay would see plaintext). Governs R2, R4.
- KTD3. **The host is the single document authority; one op in flight per guest per document, optimistic local apply, and host-side offset transforms.** Guests apply their own edits immediately, send an op with a base version, and rebase pending local edits against canonical host ops. The host deduplicates by op id, transforms against a history bounded to 256 ops or 1 MiB per file, and sends a snapshot when a guest falls below the floor. Ties at the same offset resolve by host arrival order, a delete wins over an insert inside its range, and offsets are UTF-16 code units. Rejected: resync on every version conflict (loses concurrent local text), last-writer-wins whole-document replacement (loses edits outright), a CRDT (no third-party library allowed). Governs R11.
- KTD4. **The guest workspace is a custom-scheme virtual folder backed by a file-system provider; files transfer on demand in bounded chunks.** Nothing is cloned to the guest's disk (R7). A file read returns the host document version alongside the bytes, so a guest can base its first op. The provider denies creation, deletion, and rename, and validates every path against the host workspace root (R8). Rejected: a local mirror folder (contradicts no-clone and lets foreign tools write into it). Governs R7, R8, R10.
- KTD5. **A guest save is a request to the host, never a raw provider write.** The provider records the save intent, the guest first drains its pending op queue, and the host saves the authoritative document, so the host's unsaved state cannot be clobbered and the guest's newest keystrokes are included (R9, R10). The invite is a pasteable `codegroups://` URI. Governs R9, R10.
- KTD6. **Presence is one decoration type per participant; force-follow is host-driven view pinning.** Guests render remote selections as decorations and re-apply the host's file, selection, and centered reveal on every relevant event while the hold is active (R12–R14). Rejected: a webview overlay (loses native editing). Governs R12, R13, R14.
- KTD7. **Disconnect stops guest syncing and saves, and reconnect replaces state from host snapshots.** Auto-reconnect uses bounded exponential backoff; no disconnected edit is merged (R15). Governs R15.
- KTD8. **Plain JavaScript with no build step and no third-party packages; tests use Node's test API, run with Bun.** (session-settled: user-directed — chosen over third-party packages and a hosted service: the request requires no external dependencies.) The extension loads from `src/` directly, and protocol, crypto, path, and sync logic stay free of `vscode` imports so they run under `bun test`. Trade-off: no static type checking, mitigated by JSDoc at module boundaries.
- KTD9. **Editor and session state reconcile through a shadow text model, not an "applying remote" flag.** Remote ops update the model, a minimal diff is applied with `applyEdit`, and the boolean result triggers a retry against the current text. Any difference left after the apply is treated as a local op. Rejected: a boolean suppression flag (races with asynchronous change events and with VS Code rewriting an edit's shape). Governs R11, R14.
- KTD10. **The guest opens the remote workspace in a new window instead of adding a folder to the current one.** `vscode.openFolder` targets `codegroups://<room>/` with `forceNewWindow`; the invite is parked in extension global state, and the new window activates through `onFileSystem:codegroups` and reconnects. Rejected: `workspace.updateWorkspaceFolders` in the current window, which can restart the extension host and drop session state. Governs R7.
- KTD11. **Guest writes to execution-bearing metadata are refused.** The host rejects guest edits and saves to `.git/**` (including config, hooks, and any `core.hooksPath` target), `.vscode/tasks.json`, and `.vscode/launch.json`, while the host itself can still edit them. Rejected: relying only on the root boundary, which lets a guest turn a file write into command execution on the host. Governs R7.

### High-Level Technical Design

The host owns document state. The relay is a dumb, untrusted forwarder: it sees room membership, timing, and frame sizes, never plaintext.

```mermaid
flowchart TB
  subgraph HostSide[Host VS Code]
    H[Host session]
    D[Authoritative documents]
    H --- D
  end
  subgraph RelaySide[Relay you operate]
    R[TCP rooms<br/>opaque frames]
  end
  subgraph GuestSide[Guest VS Code]
    G1[Guest session + virtual folder]
    G2[Guest session + virtual folder]
  end
  H -->|outbound| R
  G1 -->|outbound| R
  G2 -->|outbound| R
  H -.->|end-to-end encrypted| G1
  H -.->|end-to-end encrypted| G2
```

Join and edit ordering:

```mermaid
sequenceDiagram
  participant G as Guest
  participant R as Relay
  participant H as Host
  G->>R: join room with relay token
  R->>H: guest connection notification
  G->>H: HMAC challenge response (content secret)
  H->>G: roster, workspace listing, open-document snapshots
  G->>H: edit base version and offset changes
  H->>H: transform against intervening ops, apply
  H->>R: versioned op broadcast
  R->>G2: forwarded opaque frame
  G2->>G2: apply via shadow diff
```

Session lifecycle:

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Hosting: start session
  Idle --> Joining: submit invite
  Joining --> Connected: handshake accepted
  Joining --> Idle: auth or protocol error
  Hosting --> Idle: end session
  Hosting --> Connected: guest joins
  Connected --> ReadOnly: guest connection lost
  ReadOnly --> Connected: reconnect plus snapshot
  ReadOnly --> Idle: leave or timeout
  Connected --> Idle: leave or host ends
```

**Document sync.** Each file has a host-side authority: the host's open `TextDocument` when one exists, otherwise a document opened by the extension. Every applied edit increments a file version. A guest applies its own edits optimistically and sends one op in flight carrying an op id, base version, and a single insert or delete range. The host deduplicates the op id, validates the range, transforms the op against the history between `baseVersion` and the current version, applies it, and sends the canonical op to every participant, one encrypted frame per recipient. The guest recognizes the echo of its own op by op id, drops it from the pending queue, and rebases anything still queued. A base version below the history floor triggers a snapshot; the guest discards pending edits and stays write-blocked until it has applied the snapshot.

**Guest window.** The join command parks the invite in extension global state and opens `codegroups://<room>/` in a new window. That window activates on the `onFileSystem:codegroups` event, registers the provider, reads the parked invite, and reconnects. Session state never depends on mutating the window the guest started from.

**Echo suppression.** Each client keeps a shadow model of the confirmed session text. A remote op updates the model, then a minimal diff is applied to the editor with `applyEdit`; a `false` result retries from the current text. After the apply settles, any remaining difference between editor and model is a local intent and becomes the next op. No boolean "applying remote" flag is used, because change events arrive asynchronously and VS Code may rewrite an edit's shape.

**Wire limits.** Control frames are capped at 64 KiB, data frames at 1 MiB with a 4 MiB hard ceiling, and file content travels in 64 KiB chunks. The relay enforces a pre-auth frame and byte budget, a per-frame deadline, idle and heartbeat timeouts, connection caps, and a bounded write queue.

**Saving.** The host saves its authoritative document on its own save or on a guest save request. A guest save first drains its pending op queue and carries the last sequence it sent; the host waits for that sequence to be applied, saves the live buffer, and acknowledges only after the save resolves. A failed save rejects the guest's write and leaves the document dirty. The guest's provider `writeFile` never sends bytes for the host to trust.

### Edge-Case Behaviors

- **Host socket drop.** The relay holds the room for 30 seconds; guests stop syncing and saving; a host reconnect with the same room credentials resumes the session. Expiry closes the room and guests are told the host ended it.
- **Relay restart.** Rooms are in memory and are lost. Guests are told the session is gone and must rejoin with a new invite; "session ended" and "session not found" are distinct messages.
- **Invite lifetime.** An invite is valid only while its session lives. Ending the session invalidates it. There is no per-invite revocation and no kick; a leaked invite grants workspace access until the session ends.
- **Host ends with pending guest text.** Guest editors keep their last text, the remote folder is removed, and saving is refused. Unacknowledged text is never written to the host.
- **Host deletes or renames an open guest file.** The host wins: the guest document is closed or left unsavable and a save is refused, so a guest cannot resurrect it.
- **Binary and oversized files.** The provider serves bytes untouched and VS Code applies its own binary handling; only text documents enter the sync engine. Reads are chunked, so there is no file-size cap.
- **Malformed or unauthenticated frame.** The connection closes without partial application, and reconnect performs a snapshot resync.
- **Protocol version.** Both sides declare a major version at handshake; a mismatch fails closed with an "update both sides" message.
- **Guest file operations.** Create, delete, and rename are refused; only file content is writable.
- **Guest leave.** A clean disconnect removes presence, frees the slot, notifies the host, and writes nothing to the host.
- **Workspace root change.** Closing or replacing the root ends the session; multi-root is out of scope and the first folder is mounted.
- **Host while the relay is down.** The host keeps editing locally, the session pauses, guests stay disconnected and cannot save, and reconnect resyncs.
- **Disconnect enforcement.** The provider rejects writes and the guest's edit sender pauses. VS Code has no per-document read-only API, so an open editor can still accept local keystrokes during an outage; the status bar says the session is offline, and those keystrokes are discarded when the reconnect snapshot arrives.
- **Host save failure.** The guest save rejects, the host document stays dirty, and both sides are told nothing was written.
- **Path containment.** The host opens each path component with a no-follow open where the platform supports it, then verifies the opened descriptor's real path before reading or writing, so a symlink swapped between check and open cannot escape the root. Platforms without no-follow keep the descriptor check and accept the documented residual race.

### Assumptions

These are plan-time bets not confirmed by the user in this run.

- There is no build step: the extension loads directly from `src/`, and `bun test` is the only test runner.
- One relay instance serves all sessions through rooms, and the operator is the host or another participant.
- One content secret covers the session, with fresh directional keys per connection. Participants are not cryptographically distinguished from one another, and there is no forward secrecy.
- The guest joins in a dedicated window, separate from their local project window.
- Guest search, `findFiles`, Git, cross-file language services, and any extension declaring `virtualWorkspaces: false` are unavailable or degraded on the remote folder.
- Data frames are capped at 1 MiB with a 4 MiB hard ceiling, and content travels in 64 KiB chunks; file size itself is not capped.
- Guests cannot create, delete, or rename files.
- The relay is configured with one relay secret shared by participants; a compromised relay can deny service and observe metadata but cannot read content.
- Any holder of the relay secret can claim the host role for a room id it knows. The room id is shared only after the host creates the session, and the first host wins; a leaked invite can race the host.
- The host's unsaved buffers are authoritative over the bytes on disk.
- Desktop VS Code is the target; the web extension host is out of scope.

### Alternatives Considered

- **Local mirror instead of virtual mount.** Rejected upstream: it reintroduces a local clone and lets the guest's tools write into a copy that diverges from the host.
- **Relay per session instead of rooms.** Rejected: more deployment steps for no benefit at this scale.
- **WebSocket instead of raw framed TCP.** Rejected: HTTP upgrade and masking add code and buy nothing because both ends belong to this product.
- **Version-check and resync instead of host-side transform.** Rejected: it discards a guest's concurrent text on every collision, which is the exact experience the feature exists to avoid.

### Risks & Dependencies

- **VS Code undo cannot distinguish remote edits.** Accepted; R11 does not promise isolated undo, and the limitation is recorded in the Product Contract dependencies.
- **Echo suppression depends on event ordering.** Mitigated by a shadow text model, per-document serialized applies, and versioned `applyEdit` retries, with tests for interleaved local and remote changes.
- **The relay is a single point of failure.** No HA is planned; sessions drop and guests reconnect when it returns.
- **A shared content secret gives no per-guest attribution.** A participant holding the content secret can derive another connection's keys once it learns that connection's handshake transcript, so presence identity is advisory and the host's authority is a protocol rule rather than a cryptographic guarantee. The host ends a session to remove everyone.
- **Rendering many concurrent cursors can cost editor performance.** Decoration updates are throttled and limited to visible editors.
- **Large files consume guest and host memory.** Chunking bounds frames, not total memory; this is an accepted limit of a live workspace.
- **The virtual workspace disables cross-file language services, Git, tasks, and debuggers for guests.** Accepted upstream as the cost of no local clone. Full-text search and `findFiles` may also stall, so guest browsing relies on the file tree and quick open.
- **Mutating the current window's folder list can restart the extension host.** Avoided by the dedicated-window design in KTD10.
- **There is no per-document read-only API.** Disconnect blocks writes and sync but cannot stop keystrokes in an already-open editor; the reconnect snapshot is authoritative.

## Output Structure

```text
package.json                 extension manifest, commands, settings
src/
  extension.js               activation, wiring
  commands.js                command registration
  config.js                  settings access
  net/                       framed socket, reconnect, relay handshake
  session/                   session lifecycle, invite, host, guest, roster
  workspace/                 file-system provider, mount, authority, sync engine
  presence/                  decorations, follow control
  ui/                        status bar, invite display
  util/                      path guard, ids
relay/
  server.js                  TCP listener, join handling
  room.js                    membership and forwarding
shared/                      framing, crypto, protocol (no vscode imports)
tests/                       node:test suites for pure modules and relay
README.md                    relay deployment, invite flow, limitations
```

---

## Implementation Units

### U1. Loadable extension, commands, and status

- **Goal:** A VS Code extension that activates, registers the session commands and settings, and shows an honest idle state before networking exists.
- **Requirements:** R1, R2, R6; F1, F6.
- **Dependencies:** none.
- **Files:** `package.json`, `.gitignore`, `README.md`, `src/extension.js`, `src/commands.js`, `src/config.js`, `src/session/session.js`, `src/ui/statusBar.js`, `src/ui/invites.js`.
- **Approach:** Manifest points `main` at `src/extension.js` with `engines.vscode`, activation events `onStartupFinished` and `onFileSystem:codegroups`, commands `codegroups.start`, `codegroups.join`, `codegroups.leave`, `codegroups.forceFollow`, and settings `codegroups.relayUrl` and `codegroups.displayName`. Join parks the invite in global state and opens the remote folder in a new window; the other commands route to a session module whose first version reports not connected. The status item reflects idle, hosting, joining, connected, and offline.
- **Patterns to follow:** Standard VS Code extension manifest and command contribution shape; no repository precedent exists.
- **Test expectation:** none — this unit is VS Code API surface and manifest wiring. Verify by launching the Extension Development Host, invoking every command, and confirming the status item changes.
- **Verification:** All four commands appear in the palette, settings are readable, and the status item renders without an error.

### U2. Framing and protocol codec

- **Goal:** A transport-independent frame codec and a validated message vocabulary shared by extension and relay.
- **Requirements:** R2, R3, R4, R15.
- **Dependencies:** U1.
- **Files:** `shared/framing.js`, `shared/protocol.js`, `tests/framing.test.js`, `tests/protocol.test.js`.
- **Approach:** Frames are a 4-byte big-endian length, a 1-byte kind, and UTF-8 JSON. Control frames are capped at 64 KiB and data frames at 1 MiB, with a 4 MiB hard ceiling enforced before allocation. The decoder consumes partial and coalesced chunks and rejects zero-length or oversized frames. The protocol module defines relay envelopes (`create`, `join`, `challenge`, `auth`, `data`, `ping`, `pong`, `error`, `bye`) and inner message kinds, validates every required field, and rejects unknown kinds.
- **Patterns to follow:** Length-prefixed framing over `node:net`; no existing local pattern.
- **Test scenarios:**
  - A join envelope and a data envelope round-trip byte-identically.
  - A frame split at every byte boundary decodes exactly once.
  - Two frames in one chunk both decode in order.
  - A data frame above 4 MiB and a control frame above 64 KiB are rejected without buffering the payload.
  - A truncated final frame waits rather than throwing.
  - Invalid UTF-8 and malformed JSON produce a protocol error.
  - An unknown kind and a missing required field are rejected.
  - A message with multibyte text reports a byte length, not a character count.
- **Verification:** `bun test tests/framing.test.js tests/protocol.test.js` passes.

### U3. Invite, key derivation, and frame encryption

- **Goal:** A pasteable invite carrying two independent secrets, plus authenticated encryption that keeps the relay blind and rejects tampering, replay, and unauthenticated joins.
- **Requirements:** R2, R4; AE5.
- **Dependencies:** U2.
- **Files:** `shared/crypto.js`, `src/session/invite.js`, `tests/crypto.test.js`, `tests/invite.test.js`.
- **Approach:** The invite is base64url-encoded JSON carrying a version, relay address, room id, relay secret, and content secret. The relay verifies a challenge-response HMAC of its configured secret under a fresh nonce for every connection. Each connection derives host-to-guest and guest-to-host keys with HKDF-SHA256 from the content secret and a transcript hash. Frames use AES-256-GCM with a 32-bit epoch and a 64-bit counter as the nonce, and the frame header is authenticated as AAD. A guest proves possession of the content secret with an HMAC challenge before the host admits it. A sequence gap or authentication failure closes the connection.
- **Patterns to follow:** Node `crypto` primitives only; no hand-rolled cipher. HKDF, `createCipheriv`, `timingSafeEqual` per the Node docs.
- **Test scenarios:**
  - `Covers AE5.` An encrypted frame decrypts to the original message, and the ciphertext contains no plaintext substring.
  - A flipped ciphertext byte, tag byte, or AAD field fails authentication.
  - A replayed or skipped sequence number closes the connection.
  - The epoch and counter produce a distinct nonce for every frame, and the counter increments by one.
  - A reconnect derives a different key pair from the same content secret.
  - The relay token and content secret are independent; neither is derivable from the other.
  - Invite parse rejects a missing field, an unknown version, an oversized payload, and a secret shorter than 32 bytes.
  - The guest HMAC challenge accepts the matching secret and rejects a wrong one.
  - A second host claim for an active room is refused.
- **Verification:** `bun test tests/crypto.test.js tests/invite.test.js` passes.

### U4. Relay server and room registry

- **Goal:** A standalone relay that admits authorized participants into rooms, forwards frames in the correct direction, and cleans up on failure.
- **Requirements:** R3, R5, R6; F1, F2, F6.
- **Dependencies:** U2, U3.
- **Files:** `relay/server.js`, `relay/room.js`, `tests/room.test.js`, `tests/relay.test.js`.
- **Approach:** `net.createServer` with the shared frame decoder. An authenticated client creates a room, the first host per room wins, and guests join by room id; the room holds at most eight. Pre-auth is bounded to 4 KiB and three frames within five seconds. Guest data goes to the host only; each host data frame names one guest and is routed there, so the host sends one encrypted frame per recipient. Ping runs every 30 seconds with a 10-second pong deadline and a 90-second idle timeout. The relay enforces a global connection cap, a per-IP cap, and a 1 MiB write queue per socket. Pre-auth failures (wrong token, duplicate host) return one uniform error, so the relay does not become a room-existence oracle. An authenticated guest gets distinct results: "ended" for a room whose tombstone it still holds, and "not found" for an unknown room. The process accepts `--port` and `--host` and logs to stderr without payloads.
- **Patterns to follow:** Node `net` and `crypto`; no existing local pattern.
- **Test scenarios:**
  - A host creates a room; a guest with the right token joins and receives the roster event.
  - A wrong token, unknown room, and duplicate host for one room are rejected with the same uniform error.
  - A second host claim for an active room is refused.
  - An unauthenticated connection that exceeds the pre-auth byte or frame budget is destroyed.
  - A ninth guest is rejected and cannot displace an existing seat.
  - A host frame addressed to one guest reaches only that guest, and the host sends one per recipient.
  - Guest data reaches only the host.
  - A host socket drop keeps the room for the grace window and a reconnect with the same credentials resumes it.
  - Grace expiry closes the room and guests receive a host-ended notice.
  - A guest rejoining an ended room receives "ended", while an unknown room receives "not found".
  - A silent peer is dropped after the idle timeout and its slot is freed.
  - A frame over the ceiling closes the connection without crashing the process.
- **Verification:** `bun test tests/room.test.js tests/relay.test.js` passes, and a manual relay start accepts a loopback client.

### U5. Client transport, reconnect, and handshake

- **Goal:** A client connection that joins a room, recovers from drops with bounded backoff, and exposes ordered send and receive to both roles.
- **Requirements:** R1, R2, R4, R15; F2, F5.
- **Dependencies:** U2, U3.
- **Files:** `src/net/client.js`, `src/net/relayClient.js`, `src/session/session.js`, `tests/client.test.js`.
- **Approach:** A framed-socket wrapper over `node:net` with a join handshake and the content-secret challenge. Reconnect uses exponential backoff from 1s to 10s with jitter. Presence updates may be dropped while connecting; control messages queue with a bound. Connection state feeds the status item and the offline switch.
- **Patterns to follow:** Node `net` client lifecycle.
- **Test scenarios:**
  - Join against a test server succeeds and emits connected with the roster.
  - A rejected token surfaces an error and returns to idle.
  - A dropped socket reconnects after the first backoff and re-joins.
  - Backoff is capped at 10s.
  - A full control queue rejects new control messages instead of growing without bound.
  - Frames received during reconnect are not replayed after resubscribe unless the session asks for snapshots.
  - A protocol major-version mismatch fails the handshake with the update-both-sides message and does not retry.
- **Verification:** `bun test tests/client.test.js` passes.

### U6. Host document authority and sync engine

- **Goal:** Authoritative host state per file, with a pure transform engine that merges concurrent guest edits without loss.
- **Requirements:** R9, R10, R11, R16; AE1, AE2.
- **Dependencies:** U3, U5.
- **Files:** `src/workspace/documentAuthority.js`, `src/workspace/syncEngine.js`, `src/session/hostSession.js`, `tests/sync-engine.test.js`.
- **Approach:** The pure engine holds text, version, and a bounded op history. `apply(op)` deduplicates by op id, validates the range, transforms a single insert or delete against the intervening history, and returns the canonical op or a snapshot request when the base version is outside the window. A delete wins over an insert inside its range, ties follow host arrival, and offsets are UTF-16. `DocumentAuthority` binds a `TextDocument`, keeps the host shadow model, converts editor changes into ops, reconciles remote ops with a minimal diff, and saves on host or guest request. The host session tracks connected guest slots for routing; the participant roster with display names and colors belongs to U9.
- **Patterns to follow:** Pure state machine modules importable by `node:test`.
- **Test scenarios:**
  - `Covers AE1.` Two inserts at the same offset from different base versions both survive, ordered by host arrival and the host's monotonic sequence.
  - An insert before another's edited range shifts the second range correctly.
  - Insert inside a deleted range is removed by the delete, and delete over an inserted range shrinks consistently.
  - Every delete-overlap branch is covered: disjoint, fully inside, fully containing, left overlap, and right overlap.
  - A stale base version outside the window yields a snapshot.
  - Sequential ops from one guest apply without transformation error.
  - A duplicate op id is acknowledged but applied once.
  - A base version newer than the current version is rejected.
  - The version increases by one per applied op.
  - A host edit racing a guest op at the same offset leaves a deterministic, converged text.
  - `Covers AE2.` A guest save after host edits leaves both the host's unsaved change and the guest's change in the authoritative text.
  - Emoji and other surrogate pairs keep offsets correct across splits.
  - A multi-range change event is batched into ordered single-range ops.
  - An edit above the frame ceiling is split into ordered sub-ops that reassemble exactly.
- **Verification:** `bun test tests/sync-engine.test.js` passes.

### U7. Remote workspace provider and mount

- **Goal:** The host workspace appears in a dedicated guest window as a browsable, editable virtual folder that cannot reach outside the root.
- **Requirements:** R7, R8, R10; AE3, AE6.
- **Dependencies:** U5, U6.
- **Files:** `src/workspace/provider.js`, `src/workspace/providerCore.js`, `src/workspace/openWindow.js`, `src/workspace/hostFiles.js`, `src/util/paths.js`, `tests/paths.test.js`, `tests/provider.test.js`.
- **Approach:** Register a `codegroups:` provider whose URI authority is the room and whose path is workspace-relative. Keep the path mapping, chunk assembly, and request logic in a `vscode`-free core; a thin adapter maps VS Code types. Reads, listings, and stats are request/response over the session, with file content in 64 KiB chunks, and a read response carries the authoritative document version with the bytes. Writes become save requests under KTD5. Create, delete, and rename throw. Path normalization rejects `..`, absolute paths, null bytes, and symlinks resolving outside the root; containment compares resolved path segments rather than string prefixes. The host then opens with no-follow where available and verifies the descriptor's real path before any read or write. Under KTD11, guest writes to execution-bearing metadata are refused. Join parks the invite and opens `codegroups://<room>/` with `forceNewWindow`; the new window activates through `onFileSystem:codegroups` and reconnects. Leaving disconnects and leaves the window showing an offline folder rather than mutating another window's folders.
- **Patterns to follow:** VS Code `FileSystemProvider` contract.
- **Test scenarios:**
  - `Covers AE3.` `..`, an absolute path, a backslash-normalized escape, a null byte, and a symlink outside the root are all rejected.
  - A normal nested path maps to the same host-relative path in both directions.
  - A file larger than the frame ceiling reassembles byte-identically from chunks.
  - `writeFile` triggers a save request and never sends raw bytes.
  - Create, delete, and rename throw.
  - A binary file round-trips byte-for-byte and never enters the text sync path.
  - A host delete or rename emits a provider change event and a later guest save is refused.
  - A symlink swapped between check and open is refused by the host's no-follow open and descriptor check.
  - A sibling directory sharing the root's string prefix is rejected.
  - A guest save to `.git/config` is refused, while the host can still save it.
  - `Covers AE6.` A guest with no local copy receives a directory listing and file content from the host.
  - The room id parsed from an opened folder URI selects the parked invite and reconnects without a manual step.
- **Verification:** `bun test tests/paths.test.js tests/provider.test.js` passes; manual browse of a real host folder from a guest window.

### U8. Guest editing, saving, and reconnect

- **Goal:** A guest can type into shared files, save through the host, and recover to a consistent state after a drop.
- **Requirements:** R10, R11, R15; AE2, AE7.
- **Dependencies:** U6, U7.
- **Files:** `src/session/guestSession.js`, `src/workspace/remoteDocuments.js`, `tests/remote-documents.test.js`.
- **Approach:** The guest keeps a shadow model of confirmed text, a queue of pending local ops, and one op in flight per document. A remote canonical op updates the model and reconciles the editor through a minimal diff; the guest drops its own echo by op id and rebases the pending queue. A `false` result from `applyEdit` retries from the current text. Save drains the pending queue, sends the last sequence, and resolves only after the host's save acknowledgement; a failed save keeps the document dirty. Disconnect pauses sending and makes provider writes fail; reconnect discards pending ops and requests snapshots for open documents before accepting edits.
- **Patterns to follow:** Shadow-model reconciliation; per-document serialized apply queue.
- **Test scenarios:**
  - `Covers AE7.` While disconnected, a local change is not queued and a save rejects.
  - A remote apply that leaves the editor equal to the model produces no outbound op.
  - A pending local op is rebased when a remote op arrives and both survive.
  - A `false` applyEdit result retries from the current text and does not duplicate an op.
  - Local then remote interleaving keeps editor and model equal to the authoritative text.
  - A snapshot replaces a diverged mirror and clears the pending queue.
  - Reconnect requests one snapshot per open document and resumes sending after all arrive.
  - Save acknowledgement resolves only after the host confirms, and a failed save keeps the document dirty.
  - A save issued with a non-empty pending queue includes the newest typed text.
  - The first op after a file read uses the version returned with the bytes.
  - A clean leave removes presence, frees the slot, and sends no host write.
  - Ending the session keeps the guest's text in its editor, removes the mount, and refuses a save.
  - A host save failure rejects the guest save and leaves the host document dirty.
- **Verification:** `bun test tests/remote-documents.test.js` passes; manual typing in a guest window reaches the host.

### U9. Presence, identity, and force-follow

- **Goal:** Participants see each other's cursors and the host can hold every guest on their view until released.
- **Requirements:** R12, R13, R14; AE4.
- **Dependencies:** U6, U8.
- **Files:** `src/session/roster.js`, `src/presence/decorations.js`, `src/presence/follow.js`, `src/presence/followReducer.js`, `tests/roster.test.js`, `tests/follow.test.js`.
- **Approach:** The host records each guest's chosen display name, assigns a palette color, and suffixes duplicate names. Presence updates are throttled to 50ms and rendered per visible editor; a caret is a one-character decoration, because empty-range decorations are unreliable. Force-follow is a host state broadcast; each guest opens the host's file, sets the selection, and centers a reveal, re-asserting on editor or selection changes until release. VS Code exposes no exact scroll offset, so a centered reveal is the contract rather than an exact scroll match. A deleted target file releases the hold with a notice. The roster and follow transitions live in `vscode`-free reducers; the decoration and editor adapters stay thin.
- **Patterns to follow:** `TextEditorDecorationType` per participant.
- **Test scenarios:**
  - `Covers AE4.` Follow state activates, pins the file and selection, survives a guest editor change, and clears on release.
  - A missing target file ends the hold without throwing.
  - Duplicate display names get distinct suffixes; colors stay stable per participant within a session.
  - Presence throttle emits at most one update per window per participant.
  - Roster removal deletes that participant's decorations.
- **Verification:** `bun test tests/roster.test.js tests/follow.test.js` passes; a two-window manual run shows labeled cursors and a working force-follow.

---

## Verification Contract

| Check | Command | Proves |
|---|---|---|
| Syntax | `find src relay shared tests -name '*.js' -print0 \| xargs -0 -n1 node --check` | Every shipped file parses |
| Unit and integration | `bun test tests/` | Framing, crypto, sync, paths, rooms, relay, client, guest documents |
| Zero dependencies | `node -e "const p=require('./package.json');process.exit(Object.keys(p.dependencies||{}).length?1:0)"` | No runtime package crept in |
| Relay smoke | `bun relay/server.js --port 8787` with two loopback clients | The process starts and serves a room |
| Relay capture | A session run through the test relay, asserting the forwarded bytes contain no plaintext | R4 and AE5 |
| Manual end-to-end | Three VS Code windows (host plus two guests) plus one loopback relay, walking AE1–AE7 | Behaviors the extension host cannot unit test, including three-client convergence |

The extension-host seam is not unit tested outside VS Code. The manual walkthrough is the only proof for decorations, editor pinning, the file-system provider as a workspace folder, and save wiring.

## Definition of Done

- All nine units are complete, and their test suites pass under `bun test tests/`.
- The syntax check passes for every JavaScript file under `src`, `relay`, `shared`, and `tests`.
- `package.json` declares no `dependencies` and no `devDependencies`.
- A three-window manual walkthrough (host plus two guests) covers AE1–AE7 with a relay on loopback.
- The relay deploys with one documented command, and the README states the invite flow and the known limitations.
- No abandoned experimental code remains in the diff.
- The Product Contract is unchanged apart from the resolved Outstanding Questions.

## Deferred / Open Questions

Items left by the 2026-12-05 requirements review. They do not block implementation; the stated defaults ship unless the author changes them.

### From 2026-12-05 review

- **Guest file creation, deletion, and renaming stay host-only** — Requirements R7 and KTD4 (P1, scope-guardian, confidence 100)

  The whole-workspace read-and-write choice can be read as including file lifecycle operations, but the plan allows content edits only. If that reading is wrong, a session stalls whenever a new file must appear. The default is content-only until the author says otherwise.
  Change: Confirm whether guests may create, delete, and rename files; if yes, add host-ordered filesystem operations to the provider and sync engine.

- **Guest writes to execution-bearing metadata are refused** — KTD11 (P2, security-lens, confidence 75)

  The workspace root is the only write boundary, so a guest could set a git hook or a task that runs on the host and turn editing access into code execution. The default refuses guest writes to `.git/**`, `.vscode/tasks.json`, and `.vscode/launch.json` while leaving source editing intact.
  Change: Confirm the refusal list; if a path should be writable by guests, remove it from the guard.
