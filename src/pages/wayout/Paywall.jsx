import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import WayoutShell from './WayoutShell'
import { supabase } from '../../lib/supabase'
import { WAYOUT_BASE } from '../../lib/wayout/brand'
import { WAYOUT_PAYMENTS_LIVE, WAYOUT_FRIEND_DISCOUNT, priceFor, guaranteeLine } from '../../lib/wayout/pricing'
import { loadBillingState, startCheckout, openBillingPortal, waitForAccess } from '../../lib/wayout/billing'

/**
 * ⭐ THE ONE DOOR TO THE PAID HALF (migration 113). The path and the
 * step-by-step pages sit inside this. With a subscription (or payments off, or
 * a grandfathered account before its date) it renders them untouched.
 * Otherwise: one plain card, one button to Stripe's checkout.
 *
 * ⚠️ The database decides, never this component: the guards in 113 refuse to
 * save a path or a walkthrough without access, and the claude function refuses
 * to write one. This only spares people a refusal.
 */
export default function RequireSubscription({ children }) {
  const [params] = useSearchParams()
  const [state, setState] = useState(null)
  const [err, setErr] = useState('')
  const [region, setRegion] = useState('')
  const [going, setGoing] = useState(false)
  const justPaid = params.get('paid') === '1'

  useEffect(() => {
    let off = false
    ;(async () => {
      try {
        const s = justPaid ? await waitForAccess() : await loadBillingState()
        if (off) return
        setState(s)
        if (!s?.has_access) {
          const { data } = await supabase.from('wayout_sessions').select('answers')
            .order('created_at', { ascending: false }).limit(1).maybeSingle()
          if (!off) setRegion(String(data?.answers?.region ?? ''))
        }
      } catch (e) {
        // Before migration 113 exists, or offline: payments off means open.
        if (!off) setState(WAYOUT_PAYMENTS_LIVE ? { error: true } : { has_access: true })
        if (!off && WAYOUT_PAYMENTS_LIVE) setErr(e.message)
      }
    })()
    return () => { off = true }
  }, [justPaid])

  if (state?.has_access) return children

  if (!state) {
    return (
      <WayoutShell title="Your path" wide>
        <div className="wayout__ov wayout__mvask">
          <div className="wayout__pworking">
            <div className="wayout__pspinner" aria-hidden="true" />
            <h2>{justPaid ? 'Finishing up your payment' : 'One moment'}</h2>
            {justPaid && <p className="wayout__pwhy">This takes a few seconds.</p>}
          </div>
        </div>
      </WayoutShell>
    )
  }

  const price = priceFor(region)
  const half = (price.cents * (1 - WAYOUT_FRIEND_DISCOUNT) / 100).toFixed(2)
  // A subscription that is still open but unpaid is fixed with a card update,
  // never a second checkout (audit 9 Dec).
  const ended = ['canceled', 'incomplete_expired'].includes(state.status)
  const failing = ['past_due', 'incomplete', 'unpaid'].includes(state.status)

  async function go() {
    setGoing(true); setErr('')
    try { await startCheckout() } catch (e) { setErr(e.message); setGoing(false) }
  }
  async function manage() {
    setGoing(true); setErr('')
    try { await openBillingPortal() } catch (e) { setErr(e.message); setGoing(false) }
  }

  return (
    <WayoutShell title="Your path">
      <div className="wayout__page wayout__paywall">
        <p className="wayout__crumb"><Link to={`${WAYOUT_BASE}/plan`}>← Your plan</Link></p>
        {justPaid ? (
          <>
            <h1>Your payment is still on its way.</h1>
            <p className="wayout__lead">Stripe has not told us yet. Give it a minute, then refresh this page. You will not be charged twice.</p>
          </>
        ) : ended ? (
          <>
            <h1>Your step-by-step help has ended.</h1>
            <p className="wayout__lead">Your plan and every step you ticked off are still here. Start again any time to pick up where you left off.</p>
          </>
        ) : (
          <>
            <h1>Your plan is free. The steps are {price.full}.</h1>
            <p className="wayout__lead">Each of your three moves broken into small steps, some only ten minutes, in the order that works. Tick them off and watch your path fill in. Cancel any time.</p>
          </>
        )}
        {state.friend_discount && !justPaid && (
          <p className="wayout__lead"><b>A friend invited you, so your first month is half off: {price.label.replace(/\d+(\.\d+)?$/, '')}{half}.</b></p>
        )}
        {!justPaid && !(failing && state.has_customer) && (
          <button className="wayout__btn wayout__btn--sun" onClick={go} disabled={going}>
            {going ? 'Opening checkout…' : ended ? `Start again, ${price.full}` : `Start your path, ${price.full}`}
          </button>
        )}
        {failing && state.has_customer && (
          <>
            <p className="wayout__lead">Your last payment did not go through. Update your card and your steps open again.</p>
            <button className="wayout__btn wayout__btn--sun" onClick={manage} disabled={going}>{going ? 'Opening…' : 'Update your card'}</button>
          </>
        )}
        <p className="wayout__paywallfine">{guaranteeLine() || 'Cancel in one click, any month.'} Payments are handled by Stripe; we never see your card.</p>
        {err && <p className="wayout__path-err" role="alert">{err}</p>}
      </div>
    </WayoutShell>
  )
}
