/**
 * Unstuck Map's Stripe secrets, read once (migration 113).
 *
 * ⚠️ A secret pasted twice in a row arrives as one doubled string (it happened:
 * the hidden-input paste shows nothing, so a second Cmd+V is easy). A Stripe key
 * or signing secret repeated exactly twice is unambiguous, so it is undone here
 * rather than failing every payment with "Invalid API Key".
 */
export function wayoutSecret(name: string): string {
  const raw = (Deno.env.get(name) ?? '').replace(/\s+/g, '')
  const half = raw.length / 2
  if (raw.length > 20 && raw.length % 2 === 0 && raw.slice(0, half) === raw.slice(half)) return raw.slice(0, half)
  return raw
}
