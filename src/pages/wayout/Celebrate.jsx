import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { tick, buzz } from '../../lib/wayout/feedback'

/**
 * ⭐ THE PATH'S CELEBRATION, SHARED. The bottom sheet, the chime, the haptic and
 * the burst of colour that a finished part gets on the path. Moved out of
 * Path.jsx (Dec 2026) so a friend's first payment on the invite side can use
 * the very same moment (Daniel: "a congrats thing like steps").
 */

export function Sheet({ children, onClose }) {
  const [on, setOn] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(id) }, [])
  useEffect(() => {
    const esc = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  // 🔴 PORTALLED TO <body>. Inside the page, an ancestor with a transform (the
  // reveal animations) makes `position: fixed` relative to IT, so the sheet sat
  // at the bottom of the whole tall page, off screen, behind a dimmed scrim.
  return createPortal(
    <div className="wayout__pportal">
      <div className={`wayout__pscrim${on ? ' is-on' : ''}`} onClick={onClose} />
      <div className={`wayout__psheet${on ? ' is-on' : ''}`} role="dialog" aria-modal="true">
        <div className="wayout__pgrab" />
        {children}
      </div>
    </div>,
    document.body,
  )
}

// ── The celebration ─────────────────────────────────────────────────────────

let fire = null

/** Chime, haptic and a short burst of colour. Only ever from a tap. */
// eslint-disable-next-line react-refresh/only-export-components -- a trigger, shared with the path
export function celebrate() {
  tick()
  buzz()
  chime()
  fire?.()
}

/** Just the colour, for a moment nobody tapped (sound needs a tap first). */
// eslint-disable-next-line react-refresh/only-export-components -- a trigger
export function burst() { fire?.() }

let ac = null
function chime() {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)()
    if (ac.state === 'suspended') ac.resume().catch(() => {})
    ;[660, 990].forEach((f, k) => {
      const o = ac.createOscillator()
      const g = ac.createGain()
      const t = ac.currentTime + 0.08 + k * 0.11
      o.type = 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
      o.connect(g).connect(ac.destination)
      o.start(t)
      o.stop(t + 0.4)
    })
  } catch {
    // Decoration. Never let it reach the caller.
  }
}

export function Confetti() {
  const ref = useRef(null)
  useEffect(() => {
    fire = () => {
      const c = ref.current
      if (!c || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      const x = c.getContext('2d')
      const dpr = window.devicePixelRatio || 1
      const w = window.innerWidth, h = window.innerHeight
      c.width = w * dpr; c.height = h * dpr
      x.setTransform(dpr, 0, 0, dpr, 0, 0)
      const cols = ['#1DB45A', '#FFB020', '#FF6B4A', '#2E9BF0', '#FFD84D']
      const bits = Array.from({ length: 90 }, () => ({
        x: w / 2, y: h * 0.55, vx: (Math.random() - 0.5) * 13, vy: -Math.random() * 15 - 5,
        r: Math.random() * 6, w: 6 + Math.random() * 6, h: 9 + Math.random() * 7,
        col: cols[Math.floor(Math.random() * cols.length)], spin: (Math.random() - 0.5) * 0.4,
      }))
      let t = 0
      const frame = () => {
        x.clearRect(0, 0, w, h)
        for (const b of bits) {
          b.x += b.vx; b.y += b.vy; b.vy += 0.45; b.vx *= 0.99; b.r += b.spin
          x.save(); x.translate(b.x, b.y); x.rotate(b.r); x.fillStyle = b.col
          x.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); x.restore()
        }
        if (++t < 110) requestAnimationFrame(frame)
        else x.clearRect(0, 0, w, h)
      }
      frame()
    }
    return () => { fire = null }
  }, [])
  if (typeof document === 'undefined') return null   // rendered outside a browser
  return createPortal(<canvas ref={ref} className="wayout__pconfetti" aria-hidden="true" />, document.body)
}

