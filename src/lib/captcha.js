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
    // Hidden until Cloudflare wants a tap. Then it covers the page, because a
    // box in the corner was missed on a phone while the button said to wait.
    // ⚠️ The 300px width is needed: left:50% squeezed it to 195px.
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;left:0;right:0;bottom:24px;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;pointer-events:none'
    const label = document.createElement('p')
    label.textContent = 'One quick check. Tap the box to keep going.'
    label.style.cssText = 'display:none;margin:0;color:#fff;font:600 18px/1.4 system-ui,sans-serif;text-align:center;padding:0 24px'
    const slot = document.createElement('div')
    slot.style.cssText = 'width:300px;max-width:100vw'
    box.append(label, slot)
    document.body.appendChild(box)
    const ask = () => {
      box.style.top = box.style.bottom = '0'
      box.style.background = 'rgba(20,28,20,.72)'
      box.style.pointerEvents = 'auto'
      box.setAttribute('role', 'dialog')
      box.setAttribute('aria-label', label.textContent)
      label.style.display = 'block'
    }
    return await new Promise(resolve => {
      let id
      const finish = t => {
        clearTimeout(timer)
        resolve(t)
        setTimeout(() => { try { window.turnstile.remove(id) } catch { /* gone */ } box.remove() }, 0)
      }
      let timer = setTimeout(() => finish(undefined), 60000)
      id = window.turnstile.render(slot, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        'before-interactive-callback': () => {
          ask()
          clearTimeout(timer)
          timer = setTimeout(() => finish(undefined), 180000)   // a person, taking their time
        },
        'timeout-callback': () => finish(undefined),
        callback: finish,
        'error-callback': () => { finish(undefined); return true },
        'expired-callback': () => finish(undefined),
      })
    })
  } catch { return undefined }
}
