import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

/**
 * ONE test account, reused by every audit script, forever.
 *
 * 🔴 WHY THIS EXISTS. Each audit script used to sign up a fresh
 * `something-${Date.now()}@example.com` on every run. By 26 Sep that had put
 * EIGHTEEN test accounts into the production auth table against seven real ones
 * — the audits were the majority of the user base. Cleaning up afterwards is the
 * wrong fix because it has to be remembered; not creating them is the right one.
 *
 * ⭐⭐ THE ACCOUNT IS FIXED, SO SIGN IN FIRST AND ONLY SIGN UP IF THAT FAILS.
 * After the first ever run there is nothing to create, so the count stops at one
 * however many times anything is audited.
 *
 * ⚠️ Deliberately NOT a secret. It holds nothing but throwaway audit sessions,
 * the password is in this file on purpose so any script can reach it without a
 * key in the environment, and it has no elevated rights — it is an ordinary user
 * exactly like the ones the audits are meant to imitate. If that ever stops
 * being true, this is the wrong mechanism.
 */
const EMAIL = 'wayout-audit@example.com'

/**
 * ⚠️ 2 Dec 2026: the human check (Turnstile) blocks password sign-in for
 * scripts. Daniel approved a one-time sign-in code for THIS account only: a
 * random code is written to its row (needs the linked Supabase CLI), then used
 * once. The email is fixed here and is never an argument.
 * ⚠️ The account must already exist; scripts can no longer sign up.
 */
export async function auditToken(URL, KEY) {
  const hash = randomBytes(28).toString('hex')
  const sql = `with u as (
    update auth.users set recovery_token = '${hash}', recovery_sent_at = now()
    where email = '${EMAIL}' returning id
  ), d as (
    delete from auth.one_time_tokens where token_type = 'recovery_token' and user_id in (select id from u)
  )
  select id from u`
  const id = execFileSync('supabase', ['db', 'query', '--linked', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .match(/"id":\s*"([0-9a-f-]{36})"/)?.[1]
  if (!id) throw new Error('audit account not found')
  execFileSync('supabase', ['db', 'query', '--linked',
    `insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to)
     select gen_random_uuid(), id, 'recovery_token', '${hash}', email from auth.users where id = '${id}' and email = '${EMAIL}'`], { stdio: 'ignore' })

  const r = await fetch(`${URL}/auth/v1/verify`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', token_hash: hash }),
  }).then(x => x.json())
  if (!r.access_token) throw new Error(`audit sign-in failed: ${r.msg || r.error_description || r.error_code || 'unknown'}`)
  return r.access_token
}
