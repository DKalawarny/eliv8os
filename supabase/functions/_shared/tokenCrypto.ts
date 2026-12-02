/**
 * AES-256-GCM encryption for QuickBooks secrets at rest.
 *
 * Intuit's security requirements say the refresh token and realmID must be
 * encrypted with AES before they are stored, with the key kept apart from the
 * data. The key lives in the Supabase secret QBO_TOKEN_KEY (32 random bytes,
 * base64), never in the database and never in the browser.
 *
 * Stored format: "enc:v1:" + base64(12-byte IV || ciphertext+tag).
 *
 * decryptSecret() passes a value WITHOUT the prefix straight through. That is
 * what lets the rows written before this existed keep working: they are read
 * as plaintext once and written back encrypted on the next refresh. It does
 * not weaken anything for new rows, which are always written encrypted.
 */

const PREFIX = 'enc:v1:'

let cachedKey: CryptoKey | null = null

async function key(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey
  const b64 = Deno.env.get('QBO_TOKEN_KEY') ?? ''
  if (!b64) throw new Error('QBO_TOKEN_KEY is not set')
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  if (raw.length !== 32) throw new Error('QBO_TOKEN_KEY must be 32 bytes (base64)')
  cachedKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return cachedKey
}

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

export async function encryptSecret(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(plain)),
  )
  const out = new Uint8Array(iv.length + ct.length)
  out.set(iv, 0)
  out.set(ct, iv.length)
  return PREFIX + toB64(out)
}

export async function decryptSecret(stored: string): Promise<string> {
  if (!isEncrypted(stored)) return stored // legacy plaintext row, see header
  const bytes = Uint8Array.from(atob(stored.slice(PREFIX.length)), (c) => c.charCodeAt(0))
  const iv = bytes.slice(0, 12)
  const ct = bytes.slice(12)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await key(), ct)
  return new TextDecoder().decode(plain)
}
