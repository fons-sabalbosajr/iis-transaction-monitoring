// AES-256-GCM at-rest encryption for the one secret this application may store
// in its own database: an API key typed into the VERA settings screen.
//
// The server environment stays the source of truth for keys. This exists only so
// an administrator without shell access to the host can still configure VERA —
// and even then the key is written encrypted, never echoed back, and only ever
// surfaced as a four-character hint.
//
// The encryption key comes from SECRET_ENCRYPTION_KEY and nothing else. It is
// deliberately NOT derived from JWT_SECRET: rotating a session secret is a
// routine, low-consequence act, and silently making every stored API key
// undecryptable would turn it into an outage. When the variable is absent this
// module reports itself unavailable and the UI disables key entry rather than
// pretending to have stored something.

import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const PREFIX = 'enc.v1.';

const rawKey = () => String(process.env.SECRET_ENCRYPTION_KEY || '').trim();

// A stable 32-byte key from whatever length of passphrase the operator supplied.
let cachedKey = null;
const derivedKey = () => {
  const secret = rawKey();
  if (!secret) return null;
  if (!cachedKey) cachedKey = crypto.createHash('sha256').update(secret).digest();
  return cachedKey;
};

/** Can secrets be stored at all? False when SECRET_ENCRYPTION_KEY is unset. */
export const isAvailable = () => Boolean(rawKey());

/** True for a value this module produced — used to spot un-migrated plaintext. */
export const isEncrypted = (value) => typeof value === 'string' && value.startsWith(PREFIX);

/**
 * Encrypt a secret for storage. Returns `enc.v1.<iv>.<tag>.<ciphertext>`, all
 * base64. Throws when no encryption key is configured — callers must check
 * `isAvailable()` first and refuse the write with a clear message.
 */
export const encryptSecret = (plaintext) => {
  const key = derivedKey();
  if (!key) throw new Error('SECRET_ENCRYPTION_KEY is not configured.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
};

/**
 * Decrypt a stored secret. Returns '' rather than throwing on anything
 * unreadable — a rotated or missing encryption key must degrade VERA to its
 * knowledge-base mode, not crash a request.
 */
export const decryptSecret = (value) => {
  const key = derivedKey();
  if (!key || !isEncrypted(value)) return '';
  try {
    const [ivPart, tagPart, dataPart] = value.slice(PREFIX.length).split('.');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivPart, 'base64'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
};

/**
 * A non-reversible display hint, e.g. `sk-a……9p-wAA`. Enough for an operator to
 * tell two keys apart, useless to anyone else.
 */
export const maskHint = (secret) => {
  const text = String(secret || '');
  if (text.length <= 8) return '••••';
  return `${text.slice(0, 4)}……${text.slice(-6)}`;
};
