#!/usr/bin/env node
const net = require('node:net');

const { FrameDecoder, FrameError, KIND_CONTROL, KIND_DATA, MAX_ABSOLUTE, decodeJson, encode } = require('../shared/framing');
const { ProtocolError, validateRelayMessage } = require('../shared/protocol');
const { randomHex, randomSecret, relayProof, verifyHmac } = require('../shared/crypto');
const { MAX_GUESTS, Room } = require('./room');

const DEFAULT_PORT = 8787;
const DEFAULT_GRACE_MS = 30_000;
const TOMBSTONE_MS = 5 * 60_000;
const AUTH_TIMEOUT_MS = 5_000;
const AUTH_MAX_FRAMES = 3;
const AUTH_MAX_BYTES = 4 * 1024;
const IDLE_MS = 90_000;
const PING_MS = 30_000;
const PONG_MS = 10_000;
const MAX_CONNECTIONS = 256;
const MAX_PER_IP = 16;
const MAX_WRITE_QUEUE = MAX_ABSOLUTE + 64 * 1024;

function createRelay(options = {}) {
  const secret = options.secret || randomSecret();
  const graceMs = options.graceMs || DEFAULT_GRACE_MS;
  const tombstoneMs = options.tombstoneMs ?? TOMBSTONE_MS;
  const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  const authMaxFrames = options.authMaxFrames ?? AUTH_MAX_FRAMES;
  const authMaxBytes = options.authMaxBytes ?? AUTH_MAX_BYTES;
  const idleMs = options.idleMs ?? IDLE_MS;
  const pingMs = options.pingMs ?? PING_MS;
  const pongMs = options.pongMs ?? PONG_MS;
  const maxConnections = options.maxConnections ?? MAX_CONNECTIONS;
  const maxPerIp = options.maxPerIp ?? MAX_PER_IP;
  const maintenanceMs = options.maintenanceMs ?? 5_000;
  const log = options.log || (() => {});
  const rooms = new Map();
  const tombstones = new Map();
  const connections = new Set();
  const perIp = new Map();
  const timers = new Set();

  function later(fn, ms) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timer.unref?.();
    timers.add(timer);
    return timer;
  }

  function sendError(connection, code, message) {
    connection.send({ t: 'error', code, message });
  }

  function deny(connection, code, message) {
    sendError(connection, code, message);
    connection.destroy();
  }

  function send(connection, message) {
    if (!connection.alive) {
      return;
    }
    const kind = message.t === 'data' ? KIND_DATA : KIND_CONTROL;
    try {
      const frame = encode(kind, message);
      const socket = connection.socket;
      if (!socket.write(frame)) {
        if (socket.writableLength > MAX_WRITE_QUEUE) {
          connection.destroy();
        }
      }
    } catch (error) {
      log(`send failed: ${error.message}`);
      connection.destroy();
    }
  }

  function makeConnection(socket) {
    const connection = {
      id: null,
      role: null,
      room: null,
      nonce: randomHex(16),
      clientNonce: null,
      alive: true,
      authed: false,
      authFrames: 0,
      authBytes: 0,
      lastSeen: Date.now(),
      lastPing: 0,
      awaitingPong: false,
      decoder: new FrameDecoder(),
      socket,
      send(message) {
        send(connection, message);
      },
      destroy() {
        if (!connection.alive) {
          return;
        }
        connection.alive = false;
        socket.destroy();
      },
      close() {
        connection.destroy();
      }
    };
    return connection;
  }

  function tombstone(roomId) {
    tombstones.set(roomId, Date.now() + tombstoneMs);
  }

  function endRoom(room, code) {
    rooms.delete(room.id);
    tombstone(room.id);
    room.closeAll(code);
  }

  function detachHost(room) {
    room.detachHost();
    room.closeGuests('host-lost');
    later(() => {
      const current = rooms.get(room.id);
      if (current === room && !room.host) {
        endRoom(room, 'host-ended');
      }
    }, graceMs);
  }

  function handleAuth(connection, message) {
    try {
      validateRelayMessage(message);
    } catch (error) {
      deny(connection, 'auth', 'Authentication failed.');
      return;
    }
    if (message.nonce !== connection.nonce) {
      deny(connection, 'auth', 'Authentication failed.');
      return;
    }
    if (!verifyHmac(secret, message.proof, 'codegroups/relay/v1', message.room, message.role, message.nonce, message.clientNonce)) {
      deny(connection, 'auth', 'Authentication failed.');
      return;
    }

    const roomId = message.room;
    const existing = rooms.get(roomId);

    if (message.role === 'host') {
      if (tombstones.has(roomId)) {
        deny(connection, 'ended', 'That session has ended.');
        return;
      }
      if (existing) {
        if (existing.host) {
          deny(connection, 'room-taken', 'A host is already in that room.');
          return;
        }
        existing.attachHost(connection);
        connection.role = 'host';
        connection.room = existing;
        connection.authed = true;
        connection.id = 'host';
        connection.send({ t: 'ready', role: 'host', id: 'host', room: roomId });
        for (const guestId of existing.guestIds()) {
          connection.send({ t: 'guest-joined', id: guestId });
        }
        for (const guest of existing.guests.values()) {
          guest.send({ t: 'rejoin' });
        }
        return;
      }
      const room = new Room(roomId, connection);
      rooms.set(roomId, room);
      connection.role = 'host';
      connection.room = room;
      connection.authed = true;
      connection.id = 'host';
      connection.send({ t: 'ready', role: 'host', id: 'host', room: roomId });
      return;
    }

    if (message.role === 'guest') {
      if (!existing && tombstones.has(roomId)) {
        deny(connection, 'ended', 'That session has ended.');
        return;
      }
      if (!existing) {
        deny(connection, 'not-found', 'No such session.');
        return;
      }
      if (existing.guestCount() >= MAX_GUESTS) {
        deny(connection, 'full', 'That session is full.');
        return;
      }
      const id = randomHex(6);
      connection.id = id;
      connection.role = 'guest';
      connection.room = existing;
      connection.authed = true;
      existing.addGuest(connection);
      connection.send({ t: 'ready', role: 'guest', id, room: roomId });
      existing.sendToHost({ t: 'guest-joined', id });
      return;
    }

    deny(connection, 'auth', 'Authentication failed.');
  }

  function handleData(connection, message) {
    if (!connection.authed || !connection.room) {
      connection.destroy();
      return;
    }
    if (connection.role === 'guest') {
      connection.room.sendToHost({ t: 'data', payload: message.payload, from: connection.id });
      return;
    }
    if (!message.to) {
      sendError(connection, 'bad-route', 'Host data frames must name a recipient.');
      return;
    }
    connection.room.sendToGuest(message.to, { t: 'data', payload: message.payload, from: 'host' });
  }

  function handleFrame(connection, frame) {
    connection.lastSeen = Date.now();
    let message;
    try {
      message = decodeJson(frame);
      if (!connection.authed) {
        connection.authFrames += 1;
        connection.authBytes += frame.payload.length;
        if (connection.authFrames > authMaxFrames || connection.authBytes > authMaxBytes) {
          connection.destroy();
          return;
        }
        if (message.t !== 'auth') {
          connection.destroy();
          return;
        }
        handleAuth(connection, message);
        return;
      }
      validateRelayMessage(message);
      switch (message.t) {
        case 'data':
          handleData(connection, message);
          return;
        case 'ping':
          connection.send({ t: 'pong' });
          return;
        case 'pong':
          connection.awaitingPong = false;
          connection.lastSeen = Date.now();
          return;
        case 'bye':
          connection.destroy();
          return;
        default:
          sendError(connection, 'unexpected', 'Unexpected message.');
      }
    } catch (error) {
      if (error instanceof ProtocolError || error instanceof FrameError) {
        if (!connection.authed) {
          sendError(connection, 'auth', 'Authentication failed.');
        } else {
          sendError(connection, 'protocol', 'Malformed message.');
        }
        connection.destroy();
        return;
      }
      log(`frame error: ${error.message}`);
      connection.destroy();
    }
  }

  const server = net.createServer({ pauseOnConnect: false }, (socket) => {
    const ip = socket.remoteAddress || 'unknown';
    if (connections.size >= maxConnections) {
      socket.destroy();
      return;
    }
    if ((perIp.get(ip) || 0) >= maxPerIp) {
      socket.destroy();
      return;
    }
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    const connection = makeConnection(socket);
    connections.add(connection);
    connection.send({ t: 'challenge', nonce: connection.nonce });

    const authTimer = setTimeout(() => {
      if (!connection.authed) {
        connection.destroy();
      }
    }, authTimeoutMs);
    authTimer.unref?.();

    socket.on('data', (chunk) => {
      if (!connection.alive) {
        return;
      }
      let frames;
      try {
        frames = connection.decoder.push(chunk);
      } catch {
        connection.destroy();
        return;
      }
      for (const frame of frames) {
        if (!connection.alive) {
          return;
        }
        handleFrame(connection, frame);
      }
    });

    socket.on('error', () => connection.destroy());
    socket.on('close', () => {
      clearTimeout(authTimer);
      connection.alive = false;
      connections.delete(connection);
      const remaining = (perIp.get(ip) || 1) - 1;
      if (remaining <= 0) {
        perIp.delete(ip);
      } else {
        perIp.set(ip, remaining);
      }
      if (!connection.authed || !connection.room) {
        return;
      }
      const room = connection.room;
      if (connection.role === 'guest') {
        room.removeGuest(connection.id);
        room.sendToHost({ t: 'guest-left', id: connection.id });
        return;
      }
      if (room.host === connection) {
        detachHost(room);
      }
    });
  });

  server.maxConnections = maxConnections;

  const maintenance = setInterval(() => {
    const now = Date.now();
    for (const [roomId, expiry] of tombstones) {
      if (expiry <= now) {
        tombstones.delete(roomId);
      }
    }
    for (const connection of connections) {
      if (!connection.alive) {
        continue;
      }
      if (connection.awaitingPong && now - connection.lastPing > pongMs) {
        connection.destroy();
        continue;
      }
      if (connection.authed && now - connection.lastPing > pingMs) {
        connection.lastPing = now;
        connection.awaitingPong = true;
        connection.send({ t: 'ping' });
      }
      if (now - connection.lastSeen > idleMs) {
        connection.destroy();
      }
    }
  }, maintenanceMs);
  maintenance.unref?.();
  timers.add(maintenance);

  function listen(port = 0, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        server.on('error', (error) => log(`server error: ${error.message}`));
        resolve(server.address());
      });
    });
  }

  function close() {
    for (const timer of timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    timers.clear();
    for (const connection of connections) {
      connection.destroy();
    }
    connections.clear();
    rooms.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, rooms, tombstones, secret, listen, close, relayProof };
}

function parseArgs(argv) {
  const args = { port: DEFAULT_PORT, host: '0.0.0.0', secret: process.env.CODEGROUPS_RELAY_SECRET || '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') {
      args.port = Number(argv[++i]);
    } else if (arg === '--host') {
      args.host = argv[++i];
    } else if (arg === '--secret') {
      args.secret = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node relay/server.js [--port 8787] [--host 0.0.0.0] [--secret <base64>]');
      process.exit(0);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const secret = args.secret || randomSecret();
  const relay = createRelay({ secret, log: (line) => console.error(`[relay] ${line}`) });
  const address = await relay.listen(args.port, args.host);
  console.log(`CodeGroups relay listening on ${address.address}:${address.port}`);
  if (args.secret) {
    console.log('Relay secret: using the configured value (not printed).');
  } else {
    console.log(`Relay secret: ${secret}`);
    console.log('Put this secret in codegroups.relaySecret and in every invite. Keep it private.');
  }
  const shutdown = async () => {
    await relay.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { createRelay, parseArgs, relayProof };
