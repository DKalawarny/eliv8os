/**
 * siteEvents — a plain counter for the public sites (27 Nov 2026).
 *
 * Answers "did anyone press play, how far did they watch, did anyone open the
 * demo". One row per event in `site_events` (migration 108). No user id, no
 * cookie, no IP, no full referrer URL: just the host they came from.
 *
 * ⚠️ Only the two real hosts send anything. Local dev, previews and the test
 * runner stay silent so they never show up as visitors.
 *
 * Sent with fetch keepalive, not the supabase client: the event has to survive
 * the page closing (a "finished the video" often happens right before they
 * leave), and it must not depend on whatever session the app has signed in.
 */

const HOSTS = {
  'eliv8os.com': 'eliv8',
  'www.eliv8os.com': 'eliv8',
  'getunstuckmap.com': 'unstuck',
  'www.getunstuckmap.com': 'unstuck',
}

export function siteFor(hostname) {
  return HOSTS[String(hostname || '').toLowerCase()] || null
}

/** Where they came from, as a host or a utm tag. Never a full URL. */
export function sourceFor(search, referrer, hostname) {
  try {
    const utm = new URLSearchParams(search || '').get('utm_source')
    if (utm) return utm.slice(0, 100)
  } catch { /* fall through */ }
  if (!referrer) return 'direct'
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, '')
    const self = String(hostname || '').replace(/^www\./, '')
    if (!host || host === self) return 'direct'
    return host.slice(0, 100)
  } catch {
    return 'direct'
  }
}

// The landing page's referrer is the one that matters. In a single-page app
// document.referrer keeps it, but capture it once anyway so later pages agree.
let firstSource = null

export function trackSiteEvent(event, label) {
  try {
    if (typeof window === 'undefined') return
    const site = siteFor(window.location.hostname)
    if (!site) return
    if (navigator.webdriver) return // headless checks (prerender, Playwright)
    const url  = import.meta.env.VITE_SUPABASE_URL
    const anon = import.meta.env.VITE_SUPABASE_ANON_KEY
    if (!url || !anon) return
    if (firstSource == null) firstSource = sourceFor(window.location.search, document.referrer, window.location.hostname)
    fetch(`${url}/rest/v1/site_events`, {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: anon,
        Authorization: `Bearer ${anon}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        site,
        event,
        label: label ? String(label).slice(0, 40) : null,
        path: window.location.pathname.slice(0, 200),
        source: firstSource,
        mobile: window.matchMedia?.('(max-width: 640px)').matches ?? null,
      }),
    }).catch(() => {})
  } catch {
    // A counter must never break the page it counts.
  }
}

/**
 * Props for a <video>: records start, halfway and finished, each once per
 * page load. Spread onto the element: <video {...videoTracking('eliv8-hero')} />
 */
const seen = new Set()
function once(key, fn) { if (!seen.has(key)) { seen.add(key); fn() } }

export function videoTracking(label) {
  return {
    onPlay: () => once(`${label}:start`, () => trackSiteEvent('video_start', label)),
    onTimeUpdate: e => {
      const v = e.currentTarget
      if (!v.duration || !isFinite(v.duration)) return
      const f = v.currentTime / v.duration
      if (f >= 0.5)  once(`${label}:half`, () => trackSiteEvent('video_half', label))
      if (f >= 0.95) once(`${label}:end`,  () => trackSiteEvent('video_end', label))
    },
    onEnded: () => once(`${label}:end`, () => trackSiteEvent('video_end', label)),
  }
}

/**
 * Which pages count as a visit. PUBLIC pages only: the marketing pages, the
 * free quiz, sign-up and sign-in. Never the app itself, never a plan, and never
 * a path that carries a token (/invite/:token, /staff/:token): a counter of
 * what strangers see, not a record of what customers do.
 * Both spellings of the Unstuck routes are listed (/stuck and /wayout/stuck).
 */
const PUBLIC_EXACT = new Set([
  '/', '/pricing', '/about', '/answers', '/security', '/privacy', '/terms',
  '/why', '/tour', '/demo', '/free-gbp-audit', '/hello', '/start', '/stuck',
  '/signup', '/login', '/enter',
])
const PUBLIC_PREFIX = ['/answers/', '/vs/', '/for/', '/stuck/']

export function isPublicPath(pathname) {
  let p = String(pathname || '/').replace(/\/+$/, '') || '/'
  if (p === '/wayout') return false             // the questions, signed in
  if (p.startsWith('/wayout/')) p = p.slice(7)  // /wayout/stuck → /stuck
  return PUBLIC_EXACT.has(p) || PUBLIC_PREFIX.some(x => p.startsWith(x))
}

let lastViewed = null
export function trackPageView(pathname) {
  if (!isPublicPath(pathname) || pathname === lastViewed) return
  lastViewed = pathname
  trackSiteEvent('page_view')
}
