const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CryptoError,
  decrypt,
  deriveKeys,
  encrypt,
  hmac,
  nonceFor,
  randomSecret,
  transcript,
  verifyHmac
} = require('../shared/crypto');

const secret = randomSecret();
const aad = { v: 1, room: 'r', sender: 'h', seq: 1 };

test('secrets are 32 bytes', () => {
  assert.equal(Buffer.from(randomSecret(), 'base64').length, 32);
  assert.throws(() => hmac('short', 'x'), CryptoError);
});

test('hmac verifies the matching proof and rejects a wrong one', () => {
  const proof = hmac(secret, 'a', 'b');
  assert.equal(verifyHmac(secret, proof, 'a', 'b'), true);
  assert.equal(verifyHmac(secret, proof, 'a', 'c'), false);
  assert.equal(verifyHmac(randomSecret(), proof, 'a', 'b'), false);
});

test('directional keys match across roles and differ by connection', () => {
  const id = transcript('room', 'host-nonce', 'guest-nonce');
  const host = deriveKeys(secret, id, 'host');
  const guest = deriveKeys(secret, id, 'guest');
  assert.deepEqual(host.sendKey, guest.recvKey);
  assert.deepEqual(host.recvKey, guest.sendKey);
  assert.notDeepEqual(host.sendKey, guest.sendKey);

  const other = deriveKeys(secret, transcript('room', 'x', 'y'), 'host');
  assert.notDeepEqual(host.sendKey, other.sendKey);
});

test('encryption round-trips and rejects tampering', () => {
  const key = deriveKeys(secret, transcript('conn'), 'host').sendKey;
  const ciphertext = encrypt(key, 7, 1, aad, 'hello');
  assert.equal(decrypt(key, 7, 1, aad, ciphertext), 'hello');

  const flipped = Buffer.from(ciphertext);
  flipped[0] ^= 1;
  assert.throws(() => decrypt(key, 7, 1, aad, flipped), CryptoError);

  const tagFlipped = Buffer.from(ciphertext);
  tagFlipped[tagFlipped.length - 1] ^= 1;
  assert.throws(() => decrypt(key, 7, 1, aad, tagFlipped), CryptoError);

  assert.throws(() => decrypt(key, 7, 1, { ...aad, seq: 2 }, ciphertext), CryptoError);
  assert.throws(() => decrypt(key, 8, 1, aad, ciphertext), CryptoError);
});

test('nonces are 12 bytes and change with epoch and sequence', () => {
  const a = nonceFor(1, 1);
  const b = nonceFor(1, 2);
  const c = nonceFor(2, 1);
  assert.equal(a.length, 12);
  assert.deepEqual(a, nonceFor(1, 1));
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.notDeepEqual(b, c);
});
