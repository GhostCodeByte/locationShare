import crypto from 'node:crypto';

const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32

/**
 * Device ids are random and carry no meaning. They are shown to the user for
 * the pairing step, so they use an alphabet without look-alike characters.
 */
export function randomDeviceId(): string {
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (const b of bytes) out += ID_ALPHABET[b & 0x1f];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

export function normaliseDeviceId(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V')
    .replace(/^(.{5})(.{5})$/, '$1-$2');
}

export function isDeviceId(input: unknown): input is string {
  return typeof input === 'string' && /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(input);
}

export function randomId(): string {
  return crypto.randomBytes(16).toString('hex');
}

/** Bearer token handed to a device. Only its hash is stored. */
export function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}
