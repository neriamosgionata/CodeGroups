const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FrameDecoder,
  FrameError,
  HEADER_BYTES,
  KIND_CONTROL,
  KIND_DATA,
  MAX_ABSOLUTE,
  encode
} = require('../shared/framing');

test('random chunk boundaries preserve a stream of frames', () => {
  const messages = Array.from({ length: 4 }, (_, index) => ({ index, text: 'x'.repeat(index * 7) }));
  const stream = Buffer.concat(messages.map((message, index) => encode(index % 2 ? KIND_DATA : KIND_CONTROL, message)));
  for (let round = 0; round < 20; round += 1) {
    const decoder = new FrameDecoder();
    const frames = [];
    let offset = 0;
    while (offset < stream.length) {
      const size = 1 + ((round * 13 + offset * 7) % 31);
      frames.push(...decoder.push(stream.subarray(offset, offset + size)));
      offset += size;
    }
    assert.equal(frames.length, messages.length);
    assert.deepEqual(frames.map((frame, index) => JSON.parse(frame.payload.toString()).index), messages.map((_, index) => index));
  }
});

test('unknown kinds and oversized data frames are rejected', () => {
  const unknown = Buffer.alloc(HEADER_BYTES + 2);
  unknown.writeUInt32BE(2, 0);
  unknown.writeUInt8(9, 4);
  unknown.write('{}', HEADER_BYTES);
  assert.throws(() => new FrameDecoder().push(unknown), FrameError);

  const oversized = Buffer.alloc(HEADER_BYTES);
  oversized.writeUInt32BE(MAX_ABSOLUTE + 1, 0);
  oversized.writeUInt8(KIND_DATA, 4);
  assert.throws(() => new FrameDecoder().push(oversized), FrameError);
});

test('empty JSON payloads and non-buffer input fail', () => {
  const empty = Buffer.alloc(HEADER_BYTES);
  empty.writeUInt32BE(0, 0);
  empty.writeUInt8(KIND_CONTROL, 4);
  const [frame] = new FrameDecoder().push(empty);
  assert.throws(() => require('../shared/framing').decodeJson(frame), FrameError);
  assert.throws(() => new FrameDecoder().push('nope'), FrameError);
  assert.throws(() => encode(42, {}), FrameError);
});
