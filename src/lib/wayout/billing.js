/**
 * Unstuck Map payments, from the browser's side (migration 113).
 *
 * ⭐ The browser never decides who has paid. It asks the database
 * (`wayout_billing_state`), and the database only believes Stripe's webhook.
 * Starting a checkout and opening the cancel page both go through the
 * `wayout-billing` edge function, which holds the Stripe key.
 */
import { supabase } from '../supabase'
import { WAYOUT_BASE } from './brand'

/** { payments_live, has_access, free_until, status, currency, current_period_end, cancel_at_period_end, has_customer, friend_discount } */
export async function loadBillingState() {
  const { data, error } = await supabase.rpc('wayout_billing_state')
  if (error) throw new Error(error.message)
  return data
}

/** Where Stripe sends them back to, on this site (with or without /wayout). */
export function returnUrls() {
  const o = window.location.origin
  return { paidUrl: `${o}${WAYOUT_BASE}/path?paid=1`, planUrl: `${o}${WAYOUT_BASE}/plan` }
}

async function billing(action, extra = {}) {
  const { data, error } = await supabase.functions.invoke('wayout-billing', {
    body: { action, ...returnUrls(), ...extra },
  })
  if (error) {
    // functions.invoke hides the body on a non-2xx; read it for the sentence.
    let msg = 'That did not go through. Try again in a moment.'
    let codeEnded = false
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; codeEnded = !!b?.code_ended } catch { /* keep the default */ }
    const e = new Error(msg)
    e.codeEnded = codeEnded
    throw e
  }
  if (!data?.url) throw new Error('That did not go through. Try again in a moment.')
  return data.url
}

/** Off to Stripe's checkout. Resolves only if it could not leave. */
export async function startCheckout({ fullPrice = false } = {}) {
  window.location.assign(await billing('checkout', fullPrice ? { fullPrice: true } : {}))
}

const CODE_WORDS = {
  invalid: 'That code was not recognised. Check it and try again.',
  used_up: 'That code has ended or been used up.',
  already: 'A code has already been used on this account.',
  paying: 'Codes are for new members, and this account already has the step-by-step help.',
  too_many: 'Too many tries today. Try again tomorrow.',
}

/**
 * A friend code (migration 115). The database checks everything: the code,
 * its cap and end date, one per person, new people only, 10 wrong tries a day.
 * Resolves { result: 'free' | 'card_month', free_until } or throws the sentence.
 */
export async function redeemCode(code) {
  const { data, error } = await supabase.rpc('wayout_redeem_code', { p_code: String(code ?? '') })
  if (error) throw new Error('That did not go through. Try again in a moment.')
  if (!data?.ok) throw new Error(CODE_WORDS[data?.result] || CODE_WORDS.invalid)
  return data
}

/** Off to Stripe's manage/cancel page. */
export async function openBillingPortal() {
  window.location.assign(await billing('portal'))
}

/**
 * Right after checkout Stripe's webhook can be a few seconds behind the
 * redirect. Ask again for up to ~15 seconds before showing the paywall.
 */
export async function waitForAccess(tries = 8, ms = 2000) {
  for (let i = 0; i < tries; i++) {
    const s = await loadBillingState()
    if (s?.has_access) return s
    await new Promise(r => setTimeout(r, ms))
  }
  return loadBillingState()
}

/** "Cancels on January 9" style date for the manage line. */
export function billingDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })
}
