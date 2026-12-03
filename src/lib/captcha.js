/**
 * Cloudflare Turnstile on every sign-in and sign-up call, both products
 * (2 Dec 2026). Usually invisible; a box appears only when Cloudflare is unsure.
 * Off until VITE_TURNSTILE_SITE_KEY is set. Supabase then checks the token.
 * ⚠️ Turn Supabase's check on only AFTER this is live, or nobody can sign in.
 */
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY
let script = null

function load() {
  script ??= new Promise((resolve, reject) => {
    if (window.turnstile) return resolve()
    const s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => { script = null; reject(new Error('blocked')) }
    document.head.appendChild(s)
  })
  return script
}

/** Supabase's own words for a failed check mean nothing to a person. */
export function captchaMessage(message) {
  return /captcha/i.test(message || '')
    ? 'We could not check that you are a real person. Refresh the page and try again. If you use an ad blocker, turn it off for this page.'
    : message
}

/** A fresh one-use token, or undefined. Never throws: the server has the last word. */
export async function captchaToken() {
  if (!SITE_KEY || typeof window === 'undefined') return undefined
  try {
    await load()
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999'
    document.body.appendChild(box)
    return await new Promise(resolve => {
      let id
      const finish = t => {
        clearTimeout(timer)
        resolve(t)
        setTimeout(() => { try { window.turnstile.remove(id) } catch { /* gone */ } box.remove() }, 0)
      }
      const timer = setTimeout(() => finish(undefined), 60000)
      id = window.turnstile.render(box, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        callback: finish,
        'error-callback': () => { finish(undefined); return true },
        'expired-callback': () => finish(undefined),
      })
    })
  } catch { return undefined }
}
