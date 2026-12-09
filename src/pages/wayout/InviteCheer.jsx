import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { WAYOUT_BASE } from '../../lib/wayout/brand'
import { WAYOUT_REFERRAL_LIVE, WAYOUT_REFERRAL_SHARE_LABEL } from '../../lib/wayout/pricing'
import { myInvites, money } from '../../lib/wayout/invites'
import { Sheet, Confetti, burst } from './Celebrate'

/**
 * ⭐ A FRIEND PAID: THE PATH'S CELEBRATION, ON THE INVITE SIDE (Daniel, 9 Dec:
 * "a congrats thing like steps"). When someone opens the app and a friend they
 * invited has started paying, or a new share has come in since they last
 * looked, the same bottom sheet and burst of colour the path gives a finished
 * part slides up once.
 *
 * ⚠️ True lines only (the plan page's rule): it names the friend only if the
 * friend chose to show their name, says what was actually earned, and when it
 * can be paid. No streaks, no "you're on fire".
 * ⚠️ Seen-marker is per person, in this browser (wayout:cheer:<user>). A second
 * device shows the same news once more, which is fine.
 * ⚠️ Waits for WAYOUT_REFERRAL_LIVE like every other money line.
 */
export default function InviteCheer() {
  const [news, setNews] = useState(null)

  useEffect(() => {
    if (!WAYOUT_REFERRAL_LIVE) return
    let off = false
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const uid = session?.user?.id
        if (!uid) return
        const invites = await myInvites()
        // ⭐ Each friend by a key that does not change (their link + when they
        // joined), so the sheet names the friend who is NEW, never just the
        // first named one (audit 9 Dec).
        const friends = invites.flatMap(i => (i.friends ?? []).map(f => ({ ...f, key: `${i.code}:${f.joined}` })))
        const paying = friends.filter(f => f.paying)
        const earned = {}
        for (const f of friends) if (Number(f.earned_cents) > 0) earned[f.currency] = (earned[f.currency] || 0) + Number(f.earned_cents)

        const key = `wayout:cheer:${uid}`
        let seen = null
        try { seen = JSON.parse(localStorage.getItem(key) || 'null') } catch { seen = null }
        const seenPayers = new Set(Array.isArray(seen?.payers) ? seen.payers : [])
        const prevEarned = seen?.earned ?? {}
        const save = () => { try { localStorage.setItem(key, JSON.stringify({ payers: paying.map(f => f.key), earned })) } catch { /* private mode */ } }

        // What is new since they last looked.
        const gained = Object.entries(earned)
          .map(([currency, cents]) => ({ currency, cents: cents - (prevEarned[currency] || 0) }))
          .filter(g => g.cents > 0)
        const fresh = paying.filter(f => !seenPayers.has(f.key))
        const newPayers = fresh.length
        if (!gained.length && newPayers <= 0) { save(); return }

        // Name a friend only if exactly one is new and they chose to be named.
        const named = newPayers === 1 ? fresh[0].name : null
        const who = named || (newPayers > 1 ? `${newPayers} people you invited` : 'Someone you invited')
        if (off) return
        setNews({ gained, newPayers, who, save })
      } catch {
        // Decoration. Never in the way of the page.
      }
    })()
    return () => { off = true }
  }, [])

  useEffect(() => { if (news) { const t = setTimeout(burst, 350); return () => clearTimeout(t) } }, [news])

  if (!news) return null
  const close = () => { news.save(); setNews(null) }
  const g = news.gained[0]

  return (
    <>
      <Sheet onClose={close}>
        <div className="wayout__pwin">
          <div className="wayout__pburst is-amber"><HeartCoin /></div>
          {g ? (
            <>
              <h3 className="wayout__pcheer">You earned {money(g.cents, g.currency)}</h3>
              {news.gained.length > 1 && <p className="wayout__pwhy">and {news.gained.slice(1).map(x => money(x.cents, x.currency)).join(', ')}</p>}
              <p className="wayout__pwhy">
                {news.newPayers > 0 ? `${news.who} ${news.newPayers > 1 ? 'are' : 'is'} paying for their steps. ` : 'A friend you invited paid for another month of their steps. '}
                Each share can be paid out 30 days after they pay.
              </p>
            </>
          ) : (
            <>
              <h3 className="wayout__pcheer">{news.who} {news.newPayers > 1 ? 'started their paths' : 'started their path'}</h3>
              <p className="wayout__pwhy">
                They are paying for their steps now. From their second month you get {WAYOUT_REFERRAL_SHARE_LABEL} of what they pay, for as long as they stay.
              </p>
            </>
          )}
        </div>
        <div className="wayout__pacts">
          <Link className="wayout__pbtn is-go" to={`${WAYOUT_BASE}/invite`} onClick={close}>See your invites</Link>
          <button type="button" className="wayout__pbtn is-soft" onClick={close}>Close</button>
        </div>
      </Sheet>
      <Confetti />
    </>
  )
}

const HeartCoin = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M14.6 9.2c-.5-.8-1.5-1.2-2.6-1.2-1.5 0-2.6.8-2.6 2s1.1 1.6 2.6 2 2.7.8 2.7 2-1.2 2-2.7 2c-1.2 0-2.2-.5-2.7-1.3M12 6.5V8M12 16v1.5" /></svg>
)
