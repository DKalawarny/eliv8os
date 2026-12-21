/**
 * wayout-billing: Unstuck Map's own door to Stripe (migration 113).
 *
 *   POST { action: 'checkout', returnBase }  -> { url } Stripe Checkout, $19/month
 *   POST { action: 'portal',   returnBase }  -> { url } Stripe's manage/cancel page
 *
 * ⚠️ ITS OWN STRIPE ACCOUNT. Unstuck Map is a separate Stripe account
 * ("Unstuck Map", Sarlia Digital Inc.), so it has its own keys and never uses
 * Eliv8's STRIPE_SECRET_KEY. Secrets:
 *   WAYOUT_STRIPE_SECRET_KEY     sk_test_... while testing, sk_live_... after
 *   WAYOUT_STRIPE_PRICE_ID       the C$19 / US$19 monthly price (one price, two currencies)
 *   WAYOUT_STRIPE_FRIEND_COUPON  optional, defaults to FRIEND_HALF_FIRST
 *
 * ⭐ The currency comes from the country they gave (answers.region): Canada
 * pays C$19, everyone else US$19 (Daniel, 7 Nov). Same rule as priceFor() in
 * src/lib/wayout/pricing.js.
 * ⭐ An invited friend's FIRST payment gets the half-off coupon. Never again.
 * ⭐ A redeemed "first month free" code (migration 115) applies its Stripe
 *   promotion code instead. The "3 months free" code never reaches Stripe.
 */
// deno-lint-ignore-file no-external-import
import Stripe from 'https://esm.sh/stripe@14.25.0?target=deno'
import { json, preflight } from '../_shared/cors.ts'
import { authedUser, serviceClient } from '../_shared/supabase.ts'
import { wayoutSecret } from '../_shared/wayoutStripe.ts'

const stripe = new Stripe(wayoutSecret('WAYOUT_STRIPE_SECRET_KEY'), {
  apiVersion: '2024-06-20',
  httpClient: Stripe.createFetchHttpClient(),
})

// Where Stripe may send people back to: our own pages only, or the site.
const SITE = 'https://getunstuckmap.com'
const OURS = /^(https:\/\/(www\.)?getunstuckmap\.com|https:\/\/(www\.)?eliv8os\.com\/wayout|http:\/\/(localhost|127\.0\.0\.1|getunstuckmap\.com)(:\d+)?(\/wayout)?)\/(path\?paid=1|plan)$/
function safeUrl(raw: unknown, fallback: string): string {
  const s = String(raw ?? '')
  return OURS.test(s) ? s : fallback
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight()
  try {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (!wayoutSecret('WAYOUT_STRIPE_SECRET_KEY')) return json({ error: 'Payments are not set up yet.' }, 503)
    const user = await authedUser(req)
    const body = await req.json().catch(() => ({})) as { action?: string; paidUrl?: string; planUrl?: string; fullPrice?: boolean }
    const paidUrl = safeUrl(body.paidUrl, `${SITE}/path?paid=1`)
    const planUrl = safeUrl(body.planUrl, `${SITE}/plan`)
    const admin = serviceClient()

    const { data: subRow } = await admin.from('wayout_subscriptions')
      .select('stripe_customer_id, status, currency').eq('user_id', user.userId).maybeSingle()
    // ⚠️ A customer made with the TEST key does not exist for the LIVE key (and
    // the other way round). Found 9 Dec at the switch to live: start fresh then.
    let sub = subRow
    if (sub?.stripe_customer_id) {
      try { await stripe.customers.retrieve(sub.stripe_customer_id) } catch (e) {
        if ((e as { code?: string }).code !== 'resource_missing') throw e
        await admin.from('wayout_subscriptions').delete().eq('user_id', user.userId)
        sub = null
      }
    }

    if (body.action === 'portal') {
      if (!sub?.stripe_customer_id) return json({ error: 'There is no subscription to manage yet.' }, 404)
      const portal = await stripe.billingPortal.sessions.create({
        customer: sub.stripe_customer_id,
        return_url: planUrl,
      })
      return json({ url: portal.url })
    }

    if (body.action !== 'checkout') return json({ error: 'Unknown action' }, 400)

    if (sub && ['active', 'trialing', 'past_due'].includes(sub.status)) {
      return json({ error: 'You already have the step-by-step help.', already: true }, 409)
    }
    const priceId = Deno.env.get('WAYOUT_STRIPE_PRICE_ID')
    if (!priceId) return json({ error: 'Payments are not set up yet.' }, 503)

    // Their country, from their latest plan.
    const { data: sess } = await admin.from('wayout_sessions')
      .select('answers').eq('user_id', user.userId)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    const region = String((sess?.answers as Record<string, unknown> | null)?.region ?? '').toLowerCase()
    // ⚠️ A Stripe customer is fixed to the currency of their first subscription;
    // asking for another one later fails. Keep theirs (audit 9 Dec).
    const currency = sub?.currency || (region === 'ca' ? 'cad' : 'usd')

    // A friend gets half off, on the first payment only.
    const [{ data: ref }, { count: paidBefore }, { data: redeemed }] = await Promise.all([
      admin.from('wayout_referrals').select('friend_id').eq('friend_id', user.userId).maybeSingle(),
      admin.from('wayout_invoices').select('stripe_invoice_id', { count: 'exact', head: true }).eq('user_id', user.userId),
      admin.from('wayout_code_redemptions').select('code, kind').eq('user_id', user.userId).maybeSingle(),
    ])
    const friend = !!ref && !paidBefore
    const coupon = Deno.env.get('WAYOUT_STRIPE_FRIEND_COUPON') || 'FRIEND_HALF_FIRST'

    // 115: a "first month free" code they redeemed in the app. Stripe holds the
    // real promotion code and enforces its own cap, end date and first-time-only
    // rule. ⚠️ If it no longer works there, STOP and say so: never send someone
    // who was promised a free month to a full-price checkout. They can choose
    // full price (fullPrice: true). Stripe takes one discount, so the code (the
    // bigger one) wins over the invite's half off.
    let promo: string | null = null
    if (redeemed?.kind === 'stripe' && !paidBefore && body.fullPrice !== true) {
      const { data: row } = await admin.from('wayout_codes').select('stripe_code').eq('code', redeemed.code).maybeSingle()
      if (row?.stripe_code) {
        const found = await stripe.promotionCodes.list({ code: row.stripe_code, active: true, limit: 1 })
        promo = found.data[0]?.id ?? null
      }
      if (!promo) {
        console.error('[wayout-billing] promotion code not active in Stripe for code', redeemed.code)
        return json({ error: 'Your free-month code has ended, so this checkout would charge the full price.', code_ended: true }, 409)
      }
    }

    // ⚠️ Ask Stripe, not only our copy: a second tab or a retry must not start a
    // second subscription while one is still open (audit 9 Dec).
    if (sub?.stripe_customer_id) {
      const open = await stripe.subscriptions.list({ customer: sub.stripe_customer_id, status: 'all', limit: 10 })
      const still = open.data.find(x => ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(x.status))
      if (still) {
        return json({ error: still.status === 'active' || still.status === 'trialing'
          ? 'You already have the step-by-step help.'
          : 'Your subscription needs a card update. Use Manage or cancel on your account page.', already: true }, 409)
      }
    }

    // One Stripe customer per person, made once and kept.
    let customer = sub?.stripe_customer_id ?? null
    if (!customer) {
      const { data: u } = await admin.auth.admin.getUserById(user.userId)
      const c = await stripe.customers.create({
        email: u?.user?.email ?? undefined,
        metadata: { user_id: user.userId, app: 'unstuck' },
      })
      customer = c.id
      await admin.from('wayout_subscriptions').upsert(
        { user_id: user.userId, stripe_customer_id: customer, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' })
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      // Card only (Daniel, 9 Dec): no pay-later on a monthly plan. Apple Pay and
      // Google Pay still show; they are cards.
      payment_method_types: ['card'],
      customer,
      currency,
      client_reference_id: user.userId,
      line_items: [{ price: priceId, quantity: 1 }],
      ...(promo ? { discounts: [{ promotion_code: promo }] }
        : friend ? { discounts: [{ coupon }] }
        : { allow_promotion_codes: false }),
      subscription_data: { metadata: { user_id: user.userId, app: 'unstuck' } },
      metadata: { user_id: user.userId, app: 'unstuck' },
      success_url: paidUrl,
      cancel_url: planUrl,
    })
    return json({ url: session.url })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[wayout-billing]', msg)
    const status = /auth|jwt|token/i.test(msg) ? 401 : 500
    return json({ error: status === 401 ? 'Please sign in again.' : 'That did not go through. Try again in a moment.' }, status)
  }
})
