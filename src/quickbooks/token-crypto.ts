import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

const PREFIX = 'enc:v1:';

// Derived from the client secret, so no extra variable is needed. Rotating the secret means reconnecting.
const key = (): Buffer =>
  Buffer.from(hkdfSync('sha256', process.env.QBO_CLIENT_SECRET ?? '', 'tfarms', 'qbo-token-encryption', 32));

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Values without the prefix were stored before encryption and are returned as they are. */
export function decryptToken(stored: string): string {
  if (!stored.startsWith(PREFIX)) return stored;
  const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}
