/**
 * Minimal hand-written validation. The relay accepts a very small, very rigid
 * set of shapes; anything else is rejected before it reaches the database.
 */

export class BadRequest extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function str(v: unknown, field: string, maxLen: number): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > maxLen) {
    throw new BadRequest('invalid-field', field);
  }
  return v;
}

export function b64(v: unknown, field: string, maxLen: number): string {
  const s = str(v, field, maxLen);
  if (!B64.test(s)) throw new BadRequest('invalid-field', field);
  return s;
}

/** Exact base64 length check for fixed-size keys/signatures. */
export function b64Bytes(v: unknown, field: string, byteLen: number): string {
  const s = b64(v, field, 4 * Math.ceil(byteLen / 3) + 8);
  const decoded = Buffer.from(s, 'base64');
  if (decoded.length !== byteLen) throw new BadRequest('invalid-field', field);
  return s;
}

export function int(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v < min || v > max) {
    throw new BadRequest('invalid-field', field);
  }
  return v;
}

export function obj(v: unknown, field: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new BadRequest('invalid-field', field);
  return v as Record<string, unknown>;
}

export interface SealedBlob {
  nonce: string;
  ciphertext: string;
}

export function sealedBlob(v: unknown, field: string, maxCipherLen: number): SealedBlob {
  const o = obj(v, field);
  return {
    nonce: b64Bytes(o.nonce, `${field}.nonce`, 24),
    ciphertext: b64(o.ciphertext, `${field}.ciphertext`, maxCipherLen),
  };
}

export interface SealedMessageWire {
  v: 1;
  epoch: number;
  counter: number;
  ts: number;
  nonce: string;
  ct: string;
}

/**
 * The relay validates only the envelope framing. It cannot and must not look
 * at the ciphertext, and it deliberately does not interpret epoch/counter/ts
 * beyond range checks - replay protection is the receiving device's job.
 */
export function sealedMessage(v: unknown, field: string, maxCipherLen: number): SealedMessageWire {
  const o = obj(v, field);
  if (o.v !== 1) throw new BadRequest('unsupported-version', field);
  return {
    v: 1,
    epoch: int(o.epoch, `${field}.epoch`, 0, Number.MAX_SAFE_INTEGER),
    counter: int(o.counter, `${field}.counter`, 1, Number.MAX_SAFE_INTEGER),
    ts: int(o.ts, `${field}.ts`, 0, Number.MAX_SAFE_INTEGER),
    nonce: b64Bytes(o.nonce, `${field}.nonce`, 24),
    ct: b64(o.ct, `${field}.ct`, maxCipherLen),
  };
}

export function stringArray(v: unknown, field: string, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v) || v.length > maxItems) throw new BadRequest('invalid-field', field);
  return v.map((item, i) => str(item, `${field}[${i}]`, maxLen));
}
