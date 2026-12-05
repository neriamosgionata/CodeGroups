const test = require('node:test');
const assert = require('node:assert/strict');
const {
  FrameDecoder,
  FrameError,
  HEADER_BYTES,
  KIND_CONTROL,
  KIND_DATA,
  MAX_CONTROL,
  encode,
  decodeJson
} = require('../shared/framing');

test('control and data frames round-trip', () => {
  for (const kind of [KIND_CONTROL, KIND_DATA]) {
    const frame = encode(kind, { t: 'ping', n: 7 });
    const frames = new FrameDecoder().push(frame);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].kind, kind);
    assert.deepEqual(decodeJson(frames[0]), { t: 'ping', n: 7 });
  }
});

test('a frame split at every byte decodes exactly once', () => {
  const frame = encode(KIND_CONTROL, { t: 'auth', room: 'abc', role: 'guest' });
  for (let cut = 0; cut < frame.length; cut += 1) {
    const decoder = new FrameDecoder();
    assert.equal(decoder.push(frame.subarray(0, cut)).length, 0);
    const rest = decoder.push(frame.subarray(cut));
    assert.equal(rest.length, 1);
    assert.equal(decodeJson(rest[0]).room, 'abc');
  }
});

test('two frames in one chunk decode in order', () => {
  const one = encode(KIND_CONTROL, { n: 1 });
  const two = encode(KIND_CONTROL, { n: 2 });
  const frames = new FrameDecoder().push(Buffer.concat([one, two]));
  assert.deepEqual(frames.map((frame) => decodeJson(frame).n), [1, 2]);
});

test('a truncated frame waits', () => {
  const frame = encode(KIND_CONTROL, { t: 'ping' });
  const decoder = new FrameDecoder();
  assert.equal(decoder.push(frame.subarray(0, HEADER_BYTES + 2)).length, 0);
  assert.equal(decoder.push(frame.subarray(HEADER_BYTES + 2)).length, 1);
});

test('oversized control frames are rejected before allocation', () => {
  assert.throws(() => encode(KIND_CONTROL, { text: 'x'.repeat(MAX_CONTROL) }), FrameError);
});

test('a declared length above the cap is rejected', () => {
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32BE(MAX_CONTROL + 1, 0);
  header.writeUInt8(KIND_CONTROL, 4);
  assert.throws(() => new FrameDecoder().push(header), FrameError);
});

test('invalid utf-8 and malformed json are rejected', () => {
  const invalidUtf8 = Buffer.from([0x00, 0x00, 0x00, 0x01, KIND_CONTROL, 0xff]);
  const frames = new FrameDecoder().push(invalidUtf8);
  assert.throws(() => decodeJson(frames[0]), FrameError);

  const malformed = encode(KIND_CONTROL, { t: 'ping' });
  malformed[malformed.length - 1] = 0x7b;
  const [frame] = new FrameDecoder().push(malformed);
  assert.throws(() => decodeJson(frame), FrameError);
});

test('multibyte text is measured in bytes', () => {
  const frame = encode(KIND_CONTROL, { text: 'é😀' });
  assert.equal(frame.readUInt32BE(0), Buffer.byteLength(JSON.stringify({ text: 'é😀' }), 'utf8'));
});
