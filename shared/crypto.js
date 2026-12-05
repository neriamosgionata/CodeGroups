const crypto = require('node:crypto');
const { isBase64 } = require('./protocol');

const SECRET_BYTES = 32;

class CryptoError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CryptoError';
  }
}

function randomSecret() {
  return crypto.randomBytes(SECRET_BYTES).toString('base64');
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

function secretBuffer(secret) {
  if (!isBase64(secret)) {
    throw new CryptoError('Secret must be base64.');
  }
  const buffer = Buffer.from(secret, 'base64');
  if (buffer.length !== SECRET_BYTES) {
    throw new CryptoError('Secret must be 32 bytes.');
  }
  return buffer;
}

function hmac(secret, ...parts) {
  const mac = crypto.createHmac('sha256', secretBuffer(secret));
  for (const part of parts) {
    mac.update(String(part), 'utf8');
    mac.update('|', 'utf8');
  }
  return mac.digest('base64');
}

function verifyHmac(secret, proof, ...parts) {
  if (!isBase64(proof)) {
    return false;
  }
  const expected = Buffer.from(hmac(secret, ...parts), 'base64');
  const actual = Buffer.from(proof, 'base64');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function transcript(...parts) {
  const hash = crypto.createHash('sha256');
  for (const part of parts) {
    hash.update(String(part), 'utf8');
    hash.update('|', 'utf8');
  }
  return hash.digest('hex');
}

function hkdf(secret, salt, info) {
  const out = crypto.hkdfSync('sha256', secretBuffer(secret), Buffer.from(salt, 'utf8'), Buffer.from(info, 'utf8'), 32);
  return Buffer.from(out);
}

function deriveKeys(contentSecret, connectionId, role) {
  const hostToGuest = hkdf(contentSecret, connectionId, 'codegroups/v1/content/h2g');
  const guestToHost = hkdf(contentSecret, connectionId, 'codegroups/v1/content/g2h');
  return role === 'host'
    ? { sendKey: hostToGuest, recvKey: guestToHost }
    : { sendKey: guestToHost, recvKey: hostToGuest };
}

function nonceFor(epoch, sequence) {
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32BE(epoch >>> 0, 0);
  nonce.writeBigUInt64BE(BigInt(sequence), 4);
  return nonce;
}

function aadBuffer(aad) {
  return Buffer.from(JSON.stringify(aad), 'utf8');
}

function encrypt(key, epoch, sequence, aad, plaintext) {
  const iv = nonceFor(epoch, sequence);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  cipher.setAAD(aadBuffer(aad));
  const body = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
  return Buffer.concat([body, cipher.getAuthTag()]);
}

function decrypt(key, epoch, sequence, aad, data) {
  if (data.length < 17) {
    throw new CryptoError('Ciphertext is too short.');
  }
  const iv = nonceFor(epoch, sequence);
  const tag = data.subarray(data.length - 16);
  const body = data.subarray(0, data.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(aadBuffer(aad));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    throw new CryptoError('Authentication failed.');
  }
}

function isSecret(value) {
  try {
    secretBuffer(value);
    return true;
  } catch {
    return false;
  }
}

function relayProof(secret, room, role, nonce, clientNonce) {
  return hmac(secret, 'codegroups/relay/v1', room, role, nonce, clientNonce);
}

function fingerprint(secret) {
  return crypto.createHash('sha256').update(secretBuffer(secret)).digest('hex').slice(0, 16);
}

module.exports = {
  CryptoError,
  SECRET_BYTES,
  decrypt,
  deriveKeys,
  encrypt,
  fingerprint,
  hkdf,
  hmac,
  isSecret,
  nonceFor,
  randomHex,
  randomSecret,
  relayProof,
  transcript,
  verifyHmac
};
