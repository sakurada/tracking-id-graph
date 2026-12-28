import type {
  EmailHashAlgorithm,
  EmailHashDigest,
  EmailHashEncoding,
  EmailHashMatch,
  EmailHashOptions,
  EmailNormalization,
  EmailSaltMode,
  IdentifierKind,
  IdentifierNormalization,
  PhoneNormalization,
  TrackingIdRecord,
} from './types';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_CHARS_REGEX = /^[+\d\s().\-‐‑‒–—−ー]+$/;
const PHONE_SEPARATOR_REGEX = /[\s().\-‐‑‒–—−ー]/;
const PURE_MD5_HEX = /^[0-9a-f]{32}$/i;
const PURE_SHA1_HEX = /^[0-9a-f]{40}$/i;
const PURE_SHA224_HEX = /^[0-9a-f]{56}$/i;
const PURE_SHA256_HEX = /^[0-9a-f]{64}$/i;
const PURE_SHA384_HEX = /^[0-9a-f]{96}$/i;
const PURE_SHA512_HEX = /^[0-9a-f]{128}$/i;

const textEncoder = new TextEncoder();

export const ALL_EMAIL_NORMALIZATIONS: EmailNormalization[] = [
  'standard',
  'uppercase',
  'raw',
  'gmail_canonical',
  'gmail_no_dots',
  'strip_plus_alias',
  'nfkc',
  'trailing_newline',
];

export const ALL_PHONE_NORMALIZATIONS: PhoneNormalization[] = [
  'e164',
  'e164_digits',
  'domestic_digits',
  'domestic_hyphen',
  'domestic_no_zero',
  'e164_with_zero',
  'phone_raw',
  'trailing_newline',
];

export const ALL_EMAIL_HASH_ALGORITHMS: EmailHashAlgorithm[] = [
  'SHA-256',
  'SHA-1',
  'MD5',
  'SHA-512',
  'SHA-384',
  'SHA-224',
  'SHA3-256',
  'SHA-256(MD5)',
  'SHA-256(SHA-256)',
];

export const ALL_EMAIL_HASH_ENCODINGS: EmailHashEncoding[] = [
  'hex_lower',
  'hex_upper',
  'base64',
  'base64_nopad',
  'base64url',
  'base64_of_hex',
  'base32',
  'uuid',
];

export const ALL_EMAIL_SALT_MODES: EmailSaltMode[] = ['prefix', 'suffix', 'hmac'];

export const DEFAULT_EMAIL_HASH_OPTIONS: EmailHashOptions = {
  normalizations: [
    'standard',
    'uppercase',
    'raw',
    'gmail_canonical',
    'gmail_no_dots',
    'strip_plus_alias',
    'nfkc',
  ],
  phoneNormalizations: [
    'e164',
    'e164_digits',
    'domestic_digits',
    'domestic_hyphen',
    'domestic_no_zero',
    'e164_with_zero',
    'phone_raw',
  ],
  defaultCountryCode: '81',
  algorithms: [...ALL_EMAIL_HASH_ALGORITHMS],
  encodings: [...ALL_EMAIL_HASH_ENCODINGS],
  salt: '',
  saltModes: ['prefix', 'suffix', 'hmac'],
};

export function looksLikeEmail(input: string): boolean {
  const normalized = input.normalize('NFKC').trim();
  if (!normalized || normalized.length > 320) return false;
  return EMAIL_REGEX.test(normalized);
}

/**
 * Returns true if input looks like a phone number (e.g. `090-1234-5678`, `+819012345678`, `０９０ー１２３４ー５６７８`).
 * When `strictForSearchBox` is true, requires `+`, a separator, or leading `0` to avoid falsely
 * treating arbitrary 10-digit numeric IDs typed in the main search box as phone numbers.
 */
export function looksLikePhone(input: string, strictForSearchBox = false): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 40 || trimmed.includes('@')) return false;
  const nfkc = trimmed.normalize('NFKC');
  if (!PHONE_CHARS_REGEX.test(nfkc)) return false;
  // '+' may only appear at the very start
  const plusIdx = nfkc.indexOf('+');
  if (plusIdx > 0 || (plusIdx === 0 && nfkc.indexOf('+', 1) >= 0)) return false;

  const digits = nfkc.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return false;

  if (strictForSearchBox) {
    const hasHint =
      nfkc.startsWith('+') ||
      digits.startsWith('0') ||
      PHONE_SEPARATOR_REGEX.test(trimmed);
    if (!hasHint) return false;
  }
  return true;
}

export function classifyIdentifierKind(
  input: string,
  strictPhone = false
): IdentifierKind | null {
  if (looksLikeEmail(input)) return 'email';
  if (looksLikePhone(input, strictPhone)) return 'phone';
  return null;
}

/**
 * Parses one or more email addresses and/or phone numbers separated by newlines, commas,
 * semicolons, or whitespace (preserving internal spaces inside a single phone number like `+81 90 1234 5678`).
 */
export function parseEmailQueries(input: string, strictPhone = false): string[] {
  if (!input || !input.trim()) return [];
  const primarySegments = input.split(/[\r\n,;、，]+/);
  const result: string[] = [];
  const seen = new Set<string>();

  const tryPush = (candidate: string): boolean => {
    const trimmed = candidate.trim();
    if (!trimmed) return false;
    if (!classifyIdentifierKind(trimmed, strictPhone)) return false;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
    return true;
  };

  for (const seg of primarySegments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    // Keep intact if the whole segment is a valid email or phone (handles `+81 90 1234 5678`)
    if (tryPush(trimmed)) continue;
    // Otherwise split by whitespace (handles `a@example.com b@example.com 090-1234-5678`)
    for (const token of trimmed.split(/\s+/)) {
      tryPush(token);
    }
  }
  return result;
}

export function detectHashAlgorithmByFormat(value: string): EmailHashAlgorithm | null {
  const trimmed = value.trim();
  if (PURE_SHA512_HEX.test(trimmed)) return 'SHA-512';
  if (PURE_SHA384_HEX.test(trimmed)) return 'SHA-384';
  if (PURE_SHA256_HEX.test(trimmed)) return 'SHA-256';
  if (PURE_SHA224_HEX.test(trimmed)) return 'SHA-224';
  if (PURE_SHA1_HEX.test(trimmed)) return 'SHA-1';
  if (PURE_MD5_HEX.test(trimmed)) return 'MD5';
  return null;
}

// ============================================================================
// Output Encoders
// ============================================================================
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triple >>> 18) & 0x3f];
    out += BASE64_CHARS[(triple >>> 12) & 0x3f];
    out += has1 ? BASE64_CHARS[(triple >>> 6) & 0x3f] : '=';
    out += has2 ? BASE64_CHARS[triple & 0x3f] : '=';
  }
  return out;
}

export function bytesToBase64NoPad(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/=+$/g, '');
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const BASE32_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function bytesToBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_CHARS[(value >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_CHARS[(value << (5 - bits)) & 0x1f];
  }
  return out;
}

export function bytesToUuid(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes.subarray(0, 16));
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function encodeDigestBytes(bytes: Uint8Array, encoding: EmailHashEncoding): string {
  switch (encoding) {
    case 'hex_lower':
      return bytesToHex(bytes);
    case 'hex_upper':
      return bytesToHex(bytes).toUpperCase();
    case 'base64':
      return bytesToBase64(bytes);
    case 'base64_nopad':
      return bytesToBase64NoPad(bytes);
    case 'base64url':
      return bytesToBase64Url(bytes);
    case 'base64_of_hex':
      return bytesToBase64(textEncoder.encode(bytesToHex(bytes)));
    case 'base32':
      return bytesToBase32(bytes);
    case 'uuid':
      return bytesToUuid(bytes);
  }
}

// ============================================================================
// Bitwise Helpers
// ============================================================================
function rotl32(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

const MASK64 = 0xffffffffffffffffn;

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & MASK64;
}

function rotl64(x: bigint, n: bigint): bigint {
  return ((x << n) | (x >> (64n - n))) & MASK64;
}

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? textEncoder.encode(input) : input;
}

// ============================================================================
// Pure TypeScript SHA-256 & SHA-224 (FIPS 180-4)
// ============================================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_IV = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const SHA224_IV = [
  0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939,
  0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4,
];

function sha256Core(input: string | Uint8Array, iv: number[], outLen: number): Uint8Array {
  const msg = toBytes(input);
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;

  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let [h0, h1, h2, h3, h4, h5, h6, h7] = iv;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const full = new Uint8Array(32);
  const outView = new DataView(full.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return outLen === 32 ? full : full.slice(0, outLen);
}

export function sha256Bytes(input: string | Uint8Array): Uint8Array {
  return sha256Core(input, SHA256_IV, 32);
}

export function sha224Bytes(input: string | Uint8Array): Uint8Array {
  return sha256Core(input, SHA224_IV, 28);
}

// ============================================================================
// Pure TypeScript SHA-512 & SHA-384 (FIPS 180-4)
// ============================================================================
const SHA512_K: bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

const SHA512_IV: bigint[] = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];

const SHA384_IV: bigint[] = [
  0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
  0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n,
];

function sha512Core(input: string | Uint8Array, iv: bigint[], outLen: number): Uint8Array {
  const msg = toBytes(input);
  const bitLen = BigInt(msg.length) * 8n;

  const paddedLen = Math.ceil((msg.length + 17) / 128) * 128;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(paddedLen - 16, bitLen >> 64n, false);
  view.setBigUint64(paddedLen - 8, bitLen & MASK64, false);

  let [h0, h1, h2, h3, h4, h5, h6, h7] = iv;
  const w = new Array<bigint>(80);

  for (let offset = 0; offset < paddedLen; offset += 128) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getBigUint64(offset + i * 8, false);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const temp1 = (h + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const full = new Uint8Array(64);
  const outView = new DataView(full.buffer);
  outView.setBigUint64(0, h0, false);
  outView.setBigUint64(8, h1, false);
  outView.setBigUint64(16, h2, false);
  outView.setBigUint64(24, h3, false);
  outView.setBigUint64(32, h4, false);
  outView.setBigUint64(40, h5, false);
  outView.setBigUint64(48, h6, false);
  outView.setBigUint64(56, h7, false);
  return outLen === 64 ? full : full.slice(0, outLen);
}

export function sha512Bytes(input: string | Uint8Array): Uint8Array {
  return sha512Core(input, SHA512_IV, 64);
}

export function sha384Bytes(input: string | Uint8Array): Uint8Array {
  return sha512Core(input, SHA384_IV, 48);
}

// ============================================================================
// Pure TypeScript SHA3-256 (FIPS 202 / Keccak-f[1600])
// ============================================================================
const KECCAK_RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const KECCAK_RHO: bigint[] = [
  0n, 1n, 62n, 28n, 27n,
  36n, 44n, 6n, 55n, 20n,
  3n, 10n, 43n, 25n, 39n,
  41n, 45n, 15n, 21n, 8n,
  18n, 2n, 61n, 56n, 14n,
];

function keccakF1600(state: bigint[]): void {
  const c = new Array<bigint>(5);
  const d = new Array<bigint>(5);
  const b = new Array<bigint>(25);

  for (let round = 0; round < 24; round++) {
    // Theta
    for (let x = 0; x < 5; x++) {
      c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      d[x] = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1n);
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] ^= d[x];
      }
    }

    // Rho and Pi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const idx = x + 5 * y;
        const newX = y;
        const newY = (2 * x + 3 * y) % 5;
        b[newX + 5 * newY] = rotl64(state[idx], KECCAK_RHO[idx]);
      }
    }

    // Chi
    for (let y = 0; y < 5; y++) {
      const row = 5 * y;
      for (let x = 0; x < 5; x++) {
        state[row + x] = b[row + x] ^ ((~b[row + ((x + 1) % 5)] & MASK64) & b[row + ((x + 2) % 5)]);
      }
    }

    // Iota
    state[0] ^= KECCAK_RC[round];
  }
}

export function sha3_256Bytes(input: string | Uint8Array): Uint8Array {
  const msg = toBytes(input);
  const rate = 136; // (1600 - 512) / 8
  const state = new Array<bigint>(25).fill(0n);

  const blockCount = Math.floor(msg.length / rate) + 1;
  const padded = new Uint8Array(blockCount * rate);
  padded.set(msg);
  padded[msg.length] ^= 0x06; // SHA-3 domain separation suffix
  padded[padded.length - 1] ^= 0x80;

  const view = new DataView(padded.buffer);
  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let i = 0; i < rate / 8; i++) {
      state[i] ^= view.getBigUint64(offset + i * 8, true);
    }
    keccakF1600(state);
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) {
    outView.setBigUint64(i * 8, state[i], true);
  }
  return out;
}

// ============================================================================
// Pure TypeScript SHA-1 (FIPS 180-4)
// ============================================================================
export function sha1Bytes(input: string | Uint8Array): Uint8Array {
  const msg = toBytes(input);
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;

  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const w = new Uint32Array(80);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotl32(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  return out;
}

// ============================================================================
// Pure TypeScript MD5 (RFC 1321)
// ============================================================================
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

export function md5Bytes(input: string | Uint8Array): Uint8Array {
  const msg = toBytes(input);
  const bitLenHi = Math.floor((msg.length * 8) / 0x100000000);
  const bitLenLo = (msg.length * 8) >>> 0;

  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const m = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      m[i] = view.getUint32(offset + i * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      const temp = (F + A + MD5_K[i] + m[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl32(temp, MD5_S[i])) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

// ============================================================================
// Pure TypeScript HMAC (RFC 2104) & Double/Chained Hashes
// ============================================================================
export function hmacBytes(
  hashFn: (data: Uint8Array) => Uint8Array,
  blockSize: number,
  keyInput: string | Uint8Array,
  msgInput: string | Uint8Array
): Uint8Array {
  let key = toBytes(keyInput);
  if (key.length > blockSize) {
    key = hashFn(key);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(key);

  const oKeyPad = new Uint8Array(blockSize);
  const iKeyPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    oKeyPad[i] = paddedKey[i] ^ 0x5c;
    iKeyPad[i] = paddedKey[i] ^ 0x36;
  }

  const msg = toBytes(msgInput);
  const inner = new Uint8Array(blockSize + msg.length);
  inner.set(iKeyPad);
  inner.set(msg, blockSize);
  const innerHash = hashFn(inner);

  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(oKeyPad);
  outer.set(innerHash, blockSize);
  return hashFn(outer);
}

/** Criteo standard double hash: SHA-256 of lowercase MD5 hex string */
export function sha256OfMd5Bytes(input: string): Uint8Array {
  return sha256Bytes(bytesToHex(md5Bytes(input)));
}

/** Double SHA-256: SHA-256 of lowercase SHA-256 hex string */
export function sha256OfSha256Bytes(input: string): Uint8Array {
  return sha256Bytes(bytesToHex(sha256Bytes(input)));
}

export function sha256Hex(input: string): string {
  return bytesToHex(sha256Bytes(input));
}

export function sha512Hex(input: string): string {
  return bytesToHex(sha512Bytes(input));
}

export function sha384Hex(input: string): string {
  return bytesToHex(sha384Bytes(input));
}

export function sha224Hex(input: string): string {
  return bytesToHex(sha224Bytes(input));
}

export function sha3_256Hex(input: string): string {
  return bytesToHex(sha3_256Bytes(input));
}

export function sha1Hex(input: string): string {
  return bytesToHex(sha1Bytes(input));
}

export function md5Hex(input: string): string {
  return bytesToHex(md5Bytes(input));
}

export function sha256OfMd5Hex(input: string): string {
  return bytesToHex(sha256OfMd5Bytes(input));
}

export function sha256OfSha256Hex(input: string): string {
  return bytesToHex(sha256OfSha256Bytes(input));
}

// ============================================================================
// Email Preprocessing Variants
// ============================================================================
export function normalizeEmailVariants(
  email: string,
  enabledNormalizations: EmailNormalization[] = DEFAULT_EMAIL_HASH_OPTIONS.normalizations
): Array<{ normalization: EmailNormalization; email: string }> {
  const trimmed = email.trim();
  const nfkcTrimmed = trimmed.normalize('NFKC');
  if (!looksLikeEmail(nfkcTrimmed)) return [];

  const enabled = new Set(enabledNormalizations);
  const lower = nfkcTrimmed.toLowerCase();
  const upper = nfkcTrimmed.toUpperCase();

  const atIdx = lower.lastIndexOf('@');
  const local = atIdx > 0 ? lower.slice(0, atIdx) : '';
  const domain = atIdx > 0 ? lower.slice(atIdx + 1) : '';
  const isGmail = domain === 'gmail.com' || domain === 'googlemail.com';

  const variants: Array<{ normalization: EmailNormalization; email: string }> = [];
  const seen = new Set<string>();

  const pushVariant = (normalization: EmailNormalization, value: string) => {
    if (!enabled.has(normalization) || !value || seen.has(value)) return;
    seen.add(value);
    variants.push({ normalization, email: value });
  };

  pushVariant('standard', lower);
  pushVariant('uppercase', upper);
  pushVariant('raw', trimmed);

  if (nfkcTrimmed !== trimmed) {
    pushVariant('nfkc', nfkcTrimmed);
  }

  if (atIdx > 0) {
    const noPlus = local.split('+')[0];
    if (noPlus.length > 0 && noPlus !== local) {
      pushVariant('strip_plus_alias', `${noPlus}@${domain}`);
    }

    if (isGmail) {
      const canonicalLocal = noPlus.replace(/\./g, '');
      if (canonicalLocal.length > 0) {
        pushVariant('gmail_canonical', `${canonicalLocal}@gmail.com`);
      }
      const noDotsOnly = local.replace(/\./g, '');
      if (noDotsOnly.length > 0) {
        pushVariant('gmail_no_dots', `${noDotsOnly}@${domain}`);
      }
    }
  }

  if (enabled.has('trailing_newline')) {
    const baseForNewline = seen.has(lower) ? lower : variants[0]?.email ?? lower;
    pushVariant('trailing_newline', `${baseForNewline}\n`);
  }

  return variants;
}

/**
 * Produces normalized phone number variants used across AdTech & identity resolution:
 * - `e164`: `+819012345678` (Google Enhanced Conversions, UID2, TikTok, LINE, LiveRamp)
 * - `e164_digits`: `819012345678` (Meta Advanced Matching, Yahoo! JAPAN Ads, Pinterest)
 * - `domestic_digits`: `09012345678` (Domestic CRM / DMP without hyphens)
 * - `domestic_hyphen`: `090-1234-5678` (Domestic with standard hyphenation)
 * - `domestic_no_zero`: `9012345678` (National significant number without leading 0)
 * - `e164_with_zero`: `+8109012345678` & `8109012345678` (Common country-code + leading-0 variants)
 * - `phone_raw`: Trimmed NFKC input as entered
 * - `trailing_newline`: E.164 / domestic digits with trailing `\n`
 */
export function normalizePhoneVariants(
  phone: string,
  enabledNormalizations: PhoneNormalization[] = DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations ??
    ALL_PHONE_NORMALIZATIONS,
  defaultCountryCode = '81'
): Array<{ normalization: PhoneNormalization; value: string }> {
  const trimmed = phone.trim();
  if (!looksLikePhone(trimmed)) return [];

  const nfkc = trimmed
    .normalize('NFKC')
    .replace(/[‐‑‒–—−ー]/g, '-');
  const rawDigits = nfkc.replace(/\D/g, '');
  if (rawDigits.length < 10 || rawDigits.length > 15) return [];

  const cc = (defaultCountryCode || '81').replace(/\D/g, '') || '81';
  const enabled = new Set(enabledNormalizations);
  const variants: Array<{ normalization: PhoneNormalization; value: string }> = [];
  const seen = new Set<string>();

  const pushVariant = (normalization: PhoneNormalization, value: string) => {
    if (!enabled.has(normalization) || !value || seen.has(value)) return;
    seen.add(value);
    variants.push({ normalization, value });
  };

  let countryDigits = '';
  let nationalNoZero = '';
  let domesticWithZero = '';

  if (nfkc.startsWith('+')) {
    if (rawDigits.startsWith(cc) && rawDigits.length >= cc.length + 8) {
      countryDigits = cc;
      const rest = rawDigits.slice(cc.length);
      nationalNoZero = rest.replace(/^0+/, '');
      domesticWithZero = nationalNoZero ? `0${nationalNoZero}` : '';
    } else {
      // Other international country code: keep exact digits for E.164
      pushVariant('e164', `+${rawDigits}`);
      pushVariant('e164_digits', rawDigits);
    }
  } else if (rawDigits.startsWith('0')) {
    // Domestic number starting with 0 (e.g. 09012345678 or 0312345678)
    countryDigits = cc;
    domesticWithZero = rawDigits;
    nationalNoZero = rawDigits.replace(/^0+/, '');
  } else if (rawDigits.startsWith(cc) && rawDigits.length >= cc.length + 9) {
    // Already prefixed with country code without '+' (e.g. 819012345678)
    countryDigits = cc;
    const rest = rawDigits.slice(cc.length);
    nationalNoZero = rest.replace(/^0+/, '');
    domesticWithZero = nationalNoZero ? `0${nationalNoZero}` : '';
  } else {
    // National digits without leading 0 (e.g. 9012345678 or US 4155552671)
    countryDigits = cc;
    nationalNoZero = rawDigits;
    domesticWithZero = cc === '81' && rawDigits.length <= 10 ? `0${rawDigits}` : rawDigits;
  }

  if (countryDigits && nationalNoZero) {
    const e164Digits = `${countryDigits}${nationalNoZero}`;
    pushVariant('e164', `+${e164Digits}`);
    pushVariant('e164_digits', e164Digits);
    if (domesticWithZero) {
      pushVariant('domestic_digits', domesticWithZero);
      // Standard Japanese mobile/IP phone hyphenation (070/080/090/050: 3-4-4)
      if (
        countryDigits === '81' &&
        /^0[5789]0\d{8}$/.test(domesticWithZero)
      ) {
        pushVariant(
          'domestic_hyphen',
          `${domesticWithZero.slice(0, 3)}-${domesticWithZero.slice(3, 7)}-${domesticWithZero.slice(7)}`
        );
      }
      // Also preserve hyphenated form if user entered one
      if (nfkc.includes('-') && /^0\d+(?:-\d+)+$/.test(nfkc)) {
        pushVariant('domestic_hyphen', nfkc);
      }
    }
    pushVariant('domestic_no_zero', nationalNoZero);
    if (domesticWithZero && domesticWithZero.startsWith('0')) {
      pushVariant('e164_with_zero', `+${countryDigits}${domesticWithZero}`);
      pushVariant('e164_with_zero', `${countryDigits}${domesticWithZero}`);
    }
  }

  pushVariant('phone_raw', nfkc);
  if (trimmed !== nfkc) {
    pushVariant('phone_raw', trimmed);
  }

  if (enabled.has('trailing_newline')) {
    const base = variants[0]?.value ?? rawDigits;
    pushVariant('trailing_newline', `${base}\n`);
    if (domesticWithZero && domesticWithZero !== base) {
      pushVariant('trailing_newline', `${domesticWithZero}\n`);
    }
  }

  return variants;
}

function computeAlgorithmBytes(algorithm: EmailHashAlgorithm, input: string): Uint8Array {
  switch (algorithm) {
    case 'SHA-256':
      return sha256Bytes(input);
    case 'SHA-1':
      return sha1Bytes(input);
    case 'MD5':
      return md5Bytes(input);
    case 'SHA-512':
      return sha512Bytes(input);
    case 'SHA-384':
      return sha384Bytes(input);
    case 'SHA-224':
      return sha224Bytes(input);
    case 'SHA3-256':
      return sha3_256Bytes(input);
    case 'SHA-256(MD5)':
      return sha256OfMd5Bytes(input);
    case 'SHA-256(SHA-256)':
      return sha256OfSha256Bytes(input);
    default:
      return sha256Bytes(input);
  }
}

/**
 * Computes hash digests for an email address OR phone number across all configured
 * preprocessors, hash algorithms, encodings, and optional salt/HMAC modes.
 */
export function computeEmailHashes(
  identifier: string,
  options: EmailHashOptions = DEFAULT_EMAIL_HASH_OPTIONS
): EmailHashDigest[] {
  const trimmed = identifier.trim();
  const kind = classifyIdentifierKind(trimmed);
  if (!kind) return [];

  const variants: Array<{ normalization: IdentifierNormalization; value: string }> =
    kind === 'email'
      ? normalizeEmailVariants(trimmed, options.normalizations).map((v) => ({
          normalization: v.normalization,
          value: v.email,
        }))
      : normalizePhoneVariants(
          trimmed,
          options.phoneNormalizations ?? DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations,
          options.defaultCountryCode ?? DEFAULT_EMAIL_HASH_OPTIONS.defaultCountryCode
        );

  if (variants.length === 0) return [];

  const encodings =
    options.encodings.length > 0 ? options.encodings : DEFAULT_EMAIL_HASH_OPTIONS.encodings;
  const algorithms =
    options.algorithms.length > 0 ? options.algorithms : DEFAULT_EMAIL_HASH_OPTIONS.algorithms;

  const digests: EmailHashDigest[] = [];
  const seen = new Set<string>();

  const emitEncoded = (
    algorithm: EmailHashAlgorithm,
    bytes: Uint8Array,
    normalization: IdentifierNormalization,
    normalizedValue: string,
    saltMode?: EmailSaltMode
  ) => {
    for (const encoding of encodings) {
      const digest = encodeDigestBytes(bytes, encoding);
      const dedupeKey = `${algorithm}:${encoding}:${digest}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      digests.push({
        kind,
        sourceEmail: trimmed,
        algorithm,
        encoding,
        normalization,
        saltMode,
        normalizedEmail: normalizedValue,
        digest,
      });
    }
  };

  const salt = options.salt ?? '';
  const saltModes = new Set(options.saltModes ?? []);

  for (const variant of variants) {
    // 1. Unsalted hashes
    for (const algorithm of algorithms) {
      const bytes = computeAlgorithmBytes(algorithm, variant.value);
      emitEncoded(algorithm, bytes, variant.normalization, variant.value);
    }

    // 2. Optional salted / HMAC hashes
    if (salt.length > 0) {
      if (saltModes.has('prefix')) {
        for (const algorithm of algorithms) {
          const bytes = computeAlgorithmBytes(algorithm, `${salt}${variant.value}`);
          emitEncoded(algorithm, bytes, variant.normalization, variant.value, 'prefix');
        }
      }
      if (saltModes.has('suffix')) {
        for (const algorithm of algorithms) {
          const bytes = computeAlgorithmBytes(algorithm, `${variant.value}${salt}`);
          emitEncoded(algorithm, bytes, variant.normalization, variant.value, 'suffix');
        }
      }
      if (saltModes.has('hmac')) {
        const hmacSpecs: Array<{
          algorithm: EmailHashAlgorithm;
          baseAlg: EmailHashAlgorithm;
          fn: (data: Uint8Array) => Uint8Array;
          blockSize: number;
        }> = [
          { algorithm: 'HMAC-SHA256', baseAlg: 'SHA-256', fn: sha256Bytes, blockSize: 64 },
          { algorithm: 'HMAC-SHA512', baseAlg: 'SHA-512', fn: sha512Bytes, blockSize: 128 },
          { algorithm: 'HMAC-SHA1', baseAlg: 'SHA-1', fn: sha1Bytes, blockSize: 64 },
          { algorithm: 'HMAC-MD5', baseAlg: 'MD5', fn: md5Bytes, blockSize: 64 },
        ];
        const algSet = new Set(algorithms);
        for (const spec of hmacSpecs) {
          if (!algSet.has(spec.baseAlg)) continue;
          const bytes = hmacBytes(spec.fn, spec.blockSize, salt, variant.value);
          emitEncoded(spec.algorithm, bytes, variant.normalization, variant.value, 'hmac');
        }
      }
    }
  }

  return digests;
}

/**
 * Computes hash digests across multiple email addresses, preserving sourceEmail attribution.
 */
export function computeMultiEmailHashes(
  emails: string[],
  options: EmailHashOptions = DEFAULT_EMAIL_HASH_OPTIONS
): EmailHashDigest[] {
  const all: EmailHashDigest[] = [];
  for (const email of emails) {
    all.push(...computeEmailHashes(email, options));
  }
  return all;
}

export interface EmailHashMatcher {
  digests: EmailHashDigest[];
  matchRecord: (rec: TrackingIdRecord) => EmailHashMatch[];
  matchText: (text: string) => EmailHashMatch[];
}

function digestMatchesText(text: string, lowerText: string, d: EmailHashDigest): boolean {
  switch (d.encoding) {
    case 'hex_lower':
    case 'hex_upper':
    case 'base64':
    case 'base64_of_hex':
      return text.includes(d.digest);
    case 'base64_nopad': {
      const idx = text.indexOf(d.digest);
      if (idx < 0) return false;
      // Avoid duplicate match when text actually has '=' padding (handled by 'base64')
      return text[idx + d.digest.length] !== '=';
    }
    case 'base64url': {
      const idx = text.indexOf(d.digest);
      if (idx < 0) return false;
      return text[idx + d.digest.length] !== '=';
    }
    case 'base32':
    case 'uuid':
      return lowerText.includes(d.digest.toLowerCase());
  }
}

function toEmailHashMatch(d: EmailHashDigest): EmailHashMatch {
  return {
    kind: d.kind,
    sourceEmail: d.sourceEmail,
    algorithm: d.algorithm,
    encoding: d.encoding,
    normalization: d.normalization,
    saltMode: d.saltMode,
    normalizedEmail: d.normalizedEmail,
    digest: d.digest,
  };
}

/**
 * Builds an indexed matcher for fast multi-email hash lookup (O(1) exact lookup + targeted substring scan).
 */
export function createEmailHashMatcher(digests: EmailHashDigest[]): EmailHashMatcher {
  const exactSensitive = new Map<string, EmailHashDigest[]>();
  const exactInsensitive = new Map<string, EmailHashDigest[]>();
  let minLen = Infinity;

  for (const d of digests) {
    if (d.digest.length < minLen) minLen = d.digest.length;
    if (d.encoding === 'base32' || d.encoding === 'uuid') {
      const lowerKey = d.digest.toLowerCase();
      const arr = exactInsensitive.get(lowerKey);
      if (arr) arr.push(d);
      else exactInsensitive.set(lowerKey, [d]);
    } else {
      const arr = exactSensitive.get(d.digest);
      if (arr) arr.push(d);
      else exactSensitive.set(d.digest, [d]);
    }
  }

  const matchText = (text: string): EmailHashMatch[] => {
    if (!text || text.length < minLen || digests.length === 0) return [];
    const lowerText = text.toLowerCase();
    const matches: EmailHashMatch[] = [];
    const seen = new Set<string>();
    const matchedDigests = new Set<string>();

    const recordHit = (d: EmailHashDigest) => {
      const digestSig = `${d.sourceEmail}:${d.algorithm}:${d.normalization}:${d.saltMode ?? ''}:${d.digest}`;
      if (matchedDigests.has(digestSig)) return;
      matchedDigests.add(digestSig);

      const key = `${d.sourceEmail}:${d.algorithm}:${d.encoding}:${d.normalization}:${d.saltMode ?? ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        matches.push(toEmailHashMatch(d));
      }
    };

    // 1. O(1) exact lookups (covers all equal-length matches)
    const exactSens = exactSensitive.get(text);
    if (exactSens) {
      for (const d of exactSens) recordHit(d);
    }
    const exactInsens = exactInsensitive.get(lowerText);
    if (exactInsens) {
      for (const d of exactInsens) recordHit(d);
    }

    // 2. Substring scan ONLY for digests strictly shorter than text (e.g. tv.1~em.<hash>)
    if (text.length > minLen) {
      for (const d of digests) {
        if (d.digest.length >= text.length) continue;
        if (digestMatchesText(text, lowerText, d)) {
          recordHit(d);
        }
      }
    }

    return matches;
  };

  const matchRecord = (rec: TrackingIdRecord): EmailHashMatch[] => {
    if (digests.length === 0) return [];
    const rawCandidates = new Set<string>();
    if (rec.displayValue) rawCandidates.add(rec.displayValue);
    for (const obs of rec.observations) {
      if (obs.rawValue) rawCandidates.add(obs.rawValue);
    }

    const matches: EmailHashMatch[] = [];
    const seen = new Set<string>();

    const collectFrom = (values: Iterable<string>) => {
      for (const value of values) {
        for (const m of matchText(value)) {
          const key = `${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`;
          if (!seen.has(key)) {
            seen.add(key);
            matches.push(m);
          }
        }
      }
    };

    collectFrom(rawCandidates);
    if (matches.length === 0 && rec.id && !rawCandidates.has(rec.id)) {
      collectFrom([rec.id]);
    }

    return matches;
  };

  return { digests, matchRecord, matchText };
}

export function matchTextAgainstEmailHashes(
  text: string,
  digests: EmailHashDigest[]
): EmailHashMatch[] {
  return createEmailHashMatcher(digests).matchText(text);
}

export function matchRecordAgainstEmailHashes(
  rec: TrackingIdRecord,
  digests: EmailHashDigest[]
): EmailHashMatch[] {
  return createEmailHashMatcher(digests).matchRecord(rec);
}

export function formatEmailEncodingLabel(encoding: EmailHashEncoding): string {
  switch (encoding) {
    case 'hex_lower':
      return 'Hex';
    case 'hex_upper':
      return 'HEX';
    case 'base64':
      return 'Base64';
    case 'base64_nopad':
      return 'Base64(no=)';
    case 'base64url':
      return 'Base64URL';
    case 'base64_of_hex':
      return 'Base64(Hex)';
    case 'base32':
      return 'Base32';
    case 'uuid':
      return 'UUID';
  }
}

export function formatEmailHashBadge(match: Pick<EmailHashDigest, 'algorithm' | 'encoding' | 'saltMode'>): string {
  const enc = formatEmailEncodingLabel(match.encoding);
  const saltTag =
    match.saltMode === 'prefix'
      ? '+salt(pre)'
      : match.saltMode === 'suffix'
        ? '+salt(suf)'
        : '';
  return `${match.algorithm}${saltTag} (${enc})`;
}
