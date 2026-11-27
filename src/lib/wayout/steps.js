import { supabase } from '../supabase'
import { readSource } from './source'

/**
 * ⭐ HOW FAR PEOPLE GET, AND NOTHING ABOUT WHO THEY ARE (26 Nov 2026).
 *
 * About 7 free checks a week, 14 sessions ever. Somewhere between "Keep
 * going, next question" and the sign-in at the end almost everybody stops, and
 * nothing recorded where. Before spending on New Year ads, we have to know which
 * screen loses them.
 *
 * Each row is: a random visit id, the name of the step, an optional number
 * (which question), and the domain that brought them. No answers, no account,
 * no email, no IP. The visit id is a random value kept on this device for 30
 * days so the sign-in link (which opens a new tab) still counts as the same
 * visit; it is never joined to an account. Disclosed on the privacy page.
 *
 * ⚠️ Must never throw and never wait: a counter that breaks a screen is worse
 * than no counter.
 */
export const STEPS = [
  'home', 'stuck', 'check_q', 'check_result', 'check_continue',
  'intake_card', 'intake_wall', 'enter_open', 'enter_sent',
  'plan_seen', 'path_open',
]

const KEY = 'wayout:visit'
const DAYS = 30
const sent = new Set()

function visitId() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (v?.id && Date.now() - v.at < DAYS * 864e5) return v.id
    const id = crypto.randomUUID()
    localStorage.setItem(KEY, JSON.stringify({ id, at: Date.now() }))
    return id
  } catch { return null }
}

/** Skipped in previews, tests, prerender, and anywhere off the real site. */
function counting() {
  if (typeof window === 'undefined') return false
  if (navigator.webdriver) return false
  const h = window.location.hostname
  return h === 'getunstuckmap.com' || h === 'www.getunstuckmap.com'
}

export function step(name, n = null) {
  try {
    if (!STEPS.includes(name) || !counting()) return
    const k = `${name}:${n ?? ''}`
    if (sent.has(k)) return
    sent.add(k)
    const visit = visitId()
    if (!visit) return
    const s = readSource()
    const src = (s?.utm_source || s?.referrer || null)?.slice(0, 60) ?? null
    supabase.from('wayout_steps')
      .insert({ visit, step: name, n: Number.isInteger(n) ? n : null, src })
      .then(() => {}, () => {})
  } catch { /* never in the way */ }
}
