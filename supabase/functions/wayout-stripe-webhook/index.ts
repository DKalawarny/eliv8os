/**
 * wayout-stripe-webhook: Stripe tells Unstuck Map what happened (migration 113).
 *
 * Deploy with --no-verify-jwt: Stripe signs the request; it has no user token.
 *   supabase functions deploy wayout-stripe-webhook --no-verify-jwt
 *
 * Secrets: WAYOUT_STRIPE_SECRET_KEY, WAYOUT_STRIPE_WEBHOOK_SECRET (whsec_...).
 * Stripe endpoint: https://ufhduewbamnmoiksqgfq.supabase.co/functions/v1/wayout-stripe-webhook
 * Events: checkout.session.completed, customer.subscription.created,
 *   customer.subscription.updated, customer.subscription.deleted, invoice.paid,
 *   charge.refunded, charge.dispute.created
 *
 * What each does:
 *   subscription events  -> wayout_subscriptions (status, period end, cancel flag)
 *   invoice.paid         -> wayout_record_invoice(): the invoice once, and the
 *                           inviter's 20% from the friend's second paid month
 *   refund / dispute     -> wayout_reverse_charge(): the share comes back
 *
 * ⚠️ Every write is idempotent. Stripe retries anything that is not a 2xx for
 * three days, and events can arrive out of order.
 */
// deno-lint-ignore-file no-external-import
import Stripe from 'https://esm.sh/stripe@14.25.0?target=deno'
import { serviceClient } from '../_shared/supabase.ts'
import { wayoutSecret } from '../_shared/wayoutStripe.ts'

const stripe = new Stripe(wayoutSecret('WAYOUT_STRIPE_SECRET_KEY'), {
  apiVersion: '2024-06-20',
  httpClient: Stripe.createFetchHttpClient(),
})
const webhookSecret = wayoutSecret('WAYOUT_STRIPE_WEBHOOK_SECRET')

type Admin = ReturnType<typeof serviceClient>

/** The person behind a Stripe customer: metadata first, then our own record. */
async function userFor(admin: Admin, customer: string | null | undefined, meta?: Record<string, string> | null): Promise<string | null> {
  if (meta?.user_id) return meta.user_id
  if (!customer) return null
  const { data } = await admin.from('wayout_subscriptions').select('user_id').eq('stripe_customer_id', customer).maybeSingle()
  if (data?.user_id) return data.user_id
  const c = await stripe.customers.retrieve(customer)
  return (c && !('deleted' in c && c.deleted)) ? ((c as Stripe.Customer).metadata?.user_id ?? null) : null
}

async function saveSubscription(admin: Admin, sub: Stripe.Subscription) {
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
  const userId = await userFor(admin, customer, sub.metadata)
  if (!userId) { console.error('[wayout-webhook] no user for subscription', sub.id); return }
  // ⚠️ Audit 9 Dec: an ended subscription must never overwrite a DIFFERENT one
  // that is still running (two checkouts, or a late event for the old one).
  const ENDED = ['canceled', 'incomplete_expired', 'unpaid']
  if (ENDED.includes(sub.status)) {
    const { data: cur } = await admin.from('wayout_subscriptions')
      .select('stripe_subscription_id, status').eq('user_id', userId).maybeSingle()
    if (cur?.stripe_subscription_id && cur.stripe_subscription_id !== sub.id
        && ['active', 'trialing', 'past_due'].includes(cur.status)) {
      console.log('[wayout-webhook] ignoring ended', sub.id, 'while', cur.stripe_subscription_id, 'runs')
      return
    }
  }
  const { error } = await admin.from('wayout_subscriptions').upsert({
    user_id: userId,
    stripe_customer_id: customer,
    stripe_subscription_id: sub.id,
    status: sub.status,
    currency: sub.currency,
    current_period_end: new Date(sub.current_period_end * 1000).toISOString(),
    cancel_at_period_end: sub.cancel_at_period_end,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' })
  // A deleted account (wayout-delete cancels first, then removes the login):
  // nothing to save, and a 500 would make Stripe retry for three days.
  if (error?.code === '23503') { console.log('[wayout-webhook] account gone, skipping', sub.id); return }
  if (error) throw new Error(`save subscription: ${error.message}`)
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  const sig = req.headers.get('stripe-signature')
  const raw = await req.text()
  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(raw, sig ?? '', webhookSecret)
  } catch (err) {
    console.error('[wayout-webhook] bad signature', err instanceof Error ? err.message : err)
    return new Response('Invalid signature', { status: 400 })
  }

  const admin = serviceClient()
  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const s = event.data.object as Stripe.Checkout.Session
        if (s.mode === 'subscription' && s.subscription) {
          const sub = await stripe.subscriptions.retrieve(typeof s.subscription === 'string' ? s.subscription : s.subscription.id)
          if (!sub.metadata?.user_id && s.client_reference_id) sub.metadata = { ...sub.metadata, user_id: s.client_reference_id }
          await saveSubscription(admin, sub)
        }
        break
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        // Re-read it: events can arrive out of order, Stripe's current copy cannot.
        // Re-read with our pinned API version too (current_period_end moved in 2025).
        const sub = await stripe.subscriptions.retrieve((event.data.object as { id: string }).id)
        await saveSubscription(admin, sub)
        break
      }
      case 'invoice.paid': {
        // ⚠️ Re-read it with OUR pinned API version. The endpoint may send a newer
        // shape (from 2025 Stripe moved `charge` and `subscription_details`
        // off the invoice), and the event copy would then have neither.
        const inv = await stripe.invoices.retrieve((event.data.object as { id: string }).id)
        const customer = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id
        const userId = await userFor(admin, customer, inv.subscription_details?.metadata as Record<string, string> | null)
        if (!userId) { console.error('[wayout-webhook] no user for invoice', inv.id); break }
        let fingerprint: string | null = null
        const chargeId = typeof inv.charge === 'string' ? inv.charge : inv.charge?.id ?? null
        if (chargeId) {
          const ch = await stripe.charges.retrieve(chargeId)
          fingerprint = ch.payment_method_details?.card?.fingerprint ?? null
        }
        const { data, error } = await admin.rpc('wayout_record_invoice', {
          p_invoice: inv.id,
          p_user: userId,
          p_charge: chargeId,
          p_amount: inv.amount_paid,
          p_currency: inv.currency,
          p_fingerprint: fingerprint,
          p_paid_at: new Date((inv.status_transitions?.paid_at ?? inv.created) * 1000).toISOString(),
        })
        if (error?.code === '23503') { console.log('[wayout-webhook] account gone, invoice', inv.id); break }
        if (error) throw new Error(`record invoice: ${error.message}`)
        console.log('[wayout-webhook] invoice', inv.id, data)
        break
      }
      case 'charge.refunded':
      case 'charge.dispute.created': {
        const obj = event.data.object as Stripe.Charge | Stripe.Dispute
        // A partial refund (a goodwill dollar back) does not take the whole
        // share; only a full refund or a dispute does. Audit 9 Dec.
        if (event.type === 'charge.refunded' && !(obj as Stripe.Charge).refunded) {
          console.log('[wayout-webhook] partial refund, share kept', (obj as Stripe.Charge).id)
          break
        }
        const chargeId = event.type === 'charge.refunded'
          ? (obj as Stripe.Charge).id
          : (typeof (obj as Stripe.Dispute).charge === 'string' ? (obj as Stripe.Dispute).charge as string : ((obj as Stripe.Dispute).charge as Stripe.Charge).id)
        const { data, error } = await admin.rpc('wayout_reverse_charge', { p_charge: chargeId })
        if (error) throw new Error(`reverse charge: ${error.message}`)
        console.log('[wayout-webhook]', event.type, chargeId, data)
        break
      }
      default:
        break
    }
    return new Response('ok', { status: 200 })
  } catch (err) {
    console.error('[wayout-webhook]', event.type, err instanceof Error ? err.message : err)
    return new Response('retry', { status: 500 })
  }
})
