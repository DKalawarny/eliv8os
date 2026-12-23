import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import WayoutShell from './WayoutShell'
import { supabase } from '../../lib/supabase'
import { WAYOUT_BASE } from '../../lib/wayout/brand'
import { WAYOUT_PAYMENTS_LIVE, WAYOUT_FRIEND_DISCOUNT, priceFor, guaranteeLine } from '../../lib/wayout/pricing'
import { loadBillingState, startCheckout, openBillingPortal, waitForAccess, redeemCode, billingDate } from '../../lib/wayout/billing'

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
  const [codeOpen, setCodeOpen] = useState(false)
  const [code, setCode] = useState('')
  const [codeErr, setCodeErr] = useState('')
  const [codeEnded, setCodeEnded] = useState(false)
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

  async function go(fullPrice = false) {
    setGoing(true); setErr('')
    try { await startCheckout({ fullPrice }) } catch (e) { setErr(e.message); setCodeEnded(!!e.codeEnded); setGoing(false) }
  }
  // 115: a friend code. The database checks it; we only ask again afterwards.
  async function applyCode(e) {
    e.preventDefault()
    if (!code.trim()) return
    setGoing(true); setCodeErr('')
    try {
      await redeemCode(code)
      setState(await loadBillingState())
      setCodeOpen(false)
    } catch (e2) { setCodeErr(e2.message) }
    setGoing(false)
  }
  const cardMonth = state.card_month && !justPaid
  const freeEnded = state.code_free_until && new Date(state.code_free_until) <= new Date()
  const firstBill = billingDate(new Date(Date.now() + 30 * 864e5).toISOString())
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
            {/* ⭐ 22 Dec 2026, a friend: "say what paying this fee gives you".
                🔴 Only what the subscription really opens (Path + Play, the two
                routes behind this page). Never a person: nobody is on the other
                end, and no line here may suggest a coach or a call. */}
            <ul className="wayout__paygets">
              <li><b>Every move broken into small steps,</b> in the order that works. Some take ten minutes.</li>
              <li><b>It asks before it writes them.</b> Two or three questions about your situation, so the steps fit you.</li>
              <li><b>Stuck on a step? Ask about it.</b> You get an answer about your plan, not a general one.</li>
              <li><b>Tick steps off</b> and watch your path fill in. Cancel any time.</li>
            </ul>
          </>
        )}
        {freeEnded && !justPaid && (
          <p className="wayout__lead">Your free months ended on {billingDate(state.code_free_until)}. Everything you did is still here.</p>
        )}
        {cardMonth && (
          <p className="wayout__lead"><b>Your code is in: your first month is free.</b> You add a card at checkout and nothing is charged until about {firstBill}. Cancel before then and you pay nothing.</p>
        )}
        {state.friend_discount && !cardMonth && !justPaid && (
          <p className="wayout__lead"><b>A friend invited you, so your first month is half off: {price.label.replace(/\d+(\.\d+)?$/, '')}{half}.</b></p>
        )}
        {!justPaid && !(failing && state.has_customer) && (
          <button className="wayout__btn wayout__btn--sun" onClick={go} disabled={going}>
            {going ? 'Opening checkout…' : cardMonth ? 'Start your free month' : ended ? `Start again, ${price.full}` : `Start your path, ${price.full}`}
          </button>
        )}
        {!justPaid && !failing && !state.has_code && (
          codeOpen ? (
            <form className="wayout__codeform" onSubmit={applyCode}>
              <label htmlFor="wayout-code" className="wayout__paywallfine">Your code</label>
              <input id="wayout-code" className="wayout__input" value={code} autoComplete="off" autoCapitalize="characters"
                spellCheck={false} maxLength={40} onChange={e => setCode(e.target.value)} />
              <button type="submit" className="wayout__btn" disabled={going || !code.trim()}>{going ? 'Checking…' : 'Use code'}</button>
              {codeErr && <p className="wayout__path-err" role="alert">{codeErr}</p>}
            </form>
          ) : (
            <button type="button" className="wayout__linkbtn" onClick={() => setCodeOpen(true)}>Have a code?</button>
          )
        )}
        {failing && state.has_customer && (
          <>
            <p className="wayout__lead">Your last payment did not go through. Update your card and your steps open again.</p>
            <button className="wayout__btn wayout__btn--sun" onClick={manage} disabled={going}>{going ? 'Opening…' : 'Update your card'}</button>
          </>
        )}
        <p className="wayout__paywallfine">{guaranteeLine() || 'Cancel in one click, any month.'} Payments are handled by Stripe; we never see your card.</p>
        {err && <p className="wayout__path-err" role="alert">{err}</p>}
        {codeEnded && (
          <button className="wayout__btn" onClick={() => go(true)} disabled={going}>Continue at {price.full}</button>
        )}
      </div>
    </WayoutShell>
  )
}
