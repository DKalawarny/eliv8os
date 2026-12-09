/**
 * ⭐⭐ wayout-delete — "Delete my account" for Unstuck Map, safely.
 *
 * 3 Oct 2026: the menu's delete was a mailto to a mailbox that does not exist.
 * delete-account (Eliv8's) cannot be reused as-is: Unstuck Map and Eliv8 share
 * ONE login, and that function deletes the whole account — an Unstuck Map user
 * who also runs an Eliv8 business (Daniel, for one) would lose the business.
 *
 * So, for the CALLER only (resolved from their own token, never the body):
 *   1. Every Unstuck Map row: sessions (→ playbooks, worth cascade). Their free
 *      check rows are kept but unlinked from them.
 *   2. The login itself ONLY if it has no Eliv8 footprint: no business_profiles
 *      row for its company, and nobody else in that company. Then the company
 *      first, the auth user second — the order delete-account documents.
 *   3. Otherwise the login and the Eliv8 business stay exactly as they were.
 */
import { json, preflight } from '../_shared/cors.ts'
import { serviceClient, missingTwoStep } from '../_shared/supabase.ts'
import { wayoutSecret } from '../_shared/wayoutStripe.ts'

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight()
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const admin = serviceClient()
  try {
    const auth = req.headers.get('Authorization') ?? ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
    if (!token) return json({ error: 'Not signed in.' }, 401)
    const { data: userRes, error: userErr } = await admin.auth.getUser(token)
    if (userErr || !userRes?.user) return json({ error: 'Not signed in.' }, 401)
    if (missingTwoStep(userRes.user, token)) return json({ error: 'Two-step code required.' }, 401)
    const userId = userRes.user.id

    // ⭐ 113: a deleted account must never be charged again. Stop any running
    // subscription at Stripe FIRST; if Stripe cannot be reached, delete nothing.
    const { data: sub } = await admin.from('wayout_subscriptions')
      .select('stripe_subscription_id, status').eq('user_id', userId).maybeSingle()
    const stripeKey = wayoutSecret('WAYOUT_STRIPE_SECRET_KEY')
    if (sub?.stripe_subscription_id && stripeKey && !['canceled', 'incomplete_expired'].includes(sub.status)) {
      const r = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(sub.stripe_subscription_id)}`, {
        method: 'DELETE', headers: { Authorization: `Bearer ${stripeKey}` },
      })
      if (!r.ok && r.status !== 404) throw new Error(`subscription cancel failed: ${r.status}`)
      await admin.from('wayout_subscriptions').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('user_id', userId)
    }

    const { error: sErr } = await admin.from('wayout_sessions').delete().eq('user_id', userId)
    if (sErr) throw new Error(`plan delete failed: ${sErr.message}`)
    await admin.from('wayout_diagnostics').update({ user_id: null }).eq('user_id', userId)
    // Invite links they made and the record of whose link brought them (migration
    // 101). An Eliv8 owner keeps their login, so the cascade from auth.users does
    // not reach these; delete them here.
    await admin.from('wayout_invites').delete().eq('user_id', userId)
    await admin.from('wayout_referrals').delete().eq('friend_id', userId)

    const { data: prof } = await admin.from('profiles').select('company_id').eq('id', userId).maybeSingle()
    const companyId = (prof as { company_id: string } | null)?.company_id ?? null
    let hasEliv8 = false
    if (companyId) {
      const [{ count: biz }, { count: others }] = await Promise.all([
        admin.from('business_profiles').select('company_id', { count: 'exact', head: true }).eq('company_id', companyId),
        admin.from('profiles').select('id', { count: 'exact', head: true }).eq('company_id', companyId).neq('id', userId),
      ])
      hasEliv8 = (biz ?? 0) > 0 || (others ?? 0) > 0
    }
    if (hasEliv8) return json({ ok: true, deleted: 'unstuck-data', keptLogin: true })

    if (companyId) {
      const { error: cErr } = await admin.from('companies').delete().eq('id', companyId)
      if (cErr) throw new Error(`company delete failed: ${cErr.message}`)
    }
    const { error: aErr } = await admin.auth.admin.deleteUser(userId)
    if (aErr) return json({ error: `Your plans were deleted but the login could not be removed (${aErr.message}). Contact us and we will finish it.` }, 500)
    return json({ ok: true, deleted: 'account', keptLogin: false })
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
