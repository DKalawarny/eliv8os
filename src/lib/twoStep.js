import { supabase } from './supabase'

/**
 * Optional two-step sign-in (an authenticator-app code), on Supabase's own
 * TOTP factors. Nobody is made to use it. For someone who turns it on, the
 * database refuses a password-only session (migration 107), so the code screen
 * (TwoStepGate) is a convenience, not the lock.
 */

/** { on: boolean, factorId: string|null } for the signed-in person. */
export async function twoStepStatus() {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) throw error
  const verified = (data?.totp ?? []).find(f => f.status === 'verified')
  return { on: !!verified, factorId: verified?.id ?? null }
}

/**
 * Start turning it on. Returns the QR code (an SVG data URL), the secret for
 * typing in by hand, and the factor id to confirm with. An earlier attempt that
 * was never confirmed is cleared first; it would otherwise block a new one.
 */
export async function startTwoStep() {
  const { data: list } = await supabase.auth.mfa.listFactors()
  for (const f of list?.all ?? []) {
    if (f.factor_type === 'totp' && f.status !== 'verified') {
      await supabase.auth.mfa.unenroll({ factorId: f.id })
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`,
  })
  if (error) throw error
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret }
}

/** Check a 6-digit code against a factor. Used to confirm setup and at sign-in. */
export async function checkCode(factorId, code) {
  const clean = String(code).replace(/\D/g, '')
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean })
  if (error) throw error
}

export async function turnOffTwoStep(factorId) {
  const { error } = await supabase.auth.mfa.unenroll({ factorId })
  if (error) throw error
  // The session still says "passed the code"; refresh so it reflects the change.
  await supabase.auth.refreshSession()
}

/** True when this session still owes a code (two-step is on, code not entered). */
export async function needsCode() {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error) return false
  return data?.nextLevel === 'aal2' && data?.currentLevel !== 'aal2'
}
