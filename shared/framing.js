const MAX_CONTROL = 64 * 1024;
const MAX_DATA = 4 * 1024 * 1024;
const MAX_ABSOLUTE = 4 * 1024 * 1024;
const HEADER_BYTES = 5;
const KIND_CONTROL = 1;
const KIND_DATA = 2;

class FrameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FrameError';
  }
}

function maxForKind(kind) {
  return kind === KIND_DATA ? MAX_DATA : MAX_CONTROL;
}

function encode(kind, value) {
  if (kind !== KIND_CONTROL && kind !== KIND_DATA) {
    throw new FrameError('Unknown frame kind.');
  }
  const payload = Buffer.from(JSON.stringify(value), 'utf8');
  const total = HEADER_BYTES + payload.length;
  if (total > MAX_ABSOLUTE || payload.length > maxForKind(kind)) {
    throw new FrameError('Frame is too large.');
  }
  const frame = Buffer.allocUnsafe(total);
  frame.writeUInt32BE(payload.length, 0);
  frame.writeUInt8(kind, 4);
  payload.copy(frame, HEADER_BYTES);
  return frame;
}

class FrameDecoder {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    if (!Buffer.isBuffer(chunk)) {
      throw new FrameError('Frame data must be a Buffer.');
    }
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames = [];
    for (;;) {
      if (this.buffer.length < HEADER_BYTES) {
        break;
      }
      const payloadLength = this.buffer.readUInt32BE(0);
      const kind = this.buffer.readUInt8(4);
      if (kind !== KIND_CONTROL && kind !== KIND_DATA) {
        throw new FrameError('Unknown frame kind.');
      }
      if (payloadLength > maxForKind(kind) || payloadLength + HEADER_BYTES > MAX_ABSOLUTE) {
        throw new FrameError('Frame is too large.');
      }
      const total = HEADER_BYTES + payloadLength;
      if (this.buffer.length < total) {
        break;
      }
      frames.push({ kind, payload: this.buffer.subarray(HEADER_BYTES, total) });
      this.buffer = this.buffer.subarray(total);
    }
    return frames;
  }
}

function decodeJson(frame) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    return JSON.parse(decoder.decode(frame.payload));
  } catch (error) {
    throw new FrameError(`Invalid frame payload: ${error.message}`);
  }
}

module.exports = {
  FrameDecoder,
  FrameError,
  HEADER_BYTES,
  KIND_CONTROL,
  KIND_DATA,
  MAX_ABSOLUTE,
  MAX_CONTROL,
  MAX_DATA,
  decodeJson,
  encode,
  maxForKind
};
