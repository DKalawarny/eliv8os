import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import WayoutShell from './WayoutShell'
import { Confirm } from './PlanThread'
import { supabase } from '../../lib/supabase'
import { clearDraft } from '../../lib/wayout/draft'
import { humanError } from '../../lib/wayout/humanError'
import { WAYOUT_BASE, WAYOUT_NAME } from '../../lib/wayout/brand'
import { loadBillingState, openBillingPortal, billingDate } from '../../lib/wayout/billing'

/**
 * ⭐⭐ YOUR DATA — download it, or delete it, yourself.
 *
 * 3 Oct 2026: both used to be an email to a mailbox that does not exist.
 * Privacy law expects a person to be able to get a copy of what is held about
 * them and to have it deleted; buttons make both real.
 * ⚠️ Delete goes through wayout-delete, which removes every Unstuck Map plan
 * and keeps the login only if it also runs an Eliv8 business (one login is
 * shared between the two products).
 */
export default function Account() {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [done, setDone] = useState(null)

  async function download() {
    setBusy('download'); setErr('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const [{ data: sessions, error: e1 }, { data: playbooks, error: e2 }, { data: invites }, { data: invitedBy }] = await Promise.all([
        supabase.from('wayout_sessions').select('*').eq('user_id', user.id),
        supabase.from('wayout_playbooks').select('*').eq('user_id', user.id),
        supabase.from('wayout_invites').select('label, code, opened, created_at').eq('user_id', user.id),
        supabase.from('wayout_referrals').select('show_to_inviter, answered, created_at').eq('friend_id', user.id),
      ])
      if (e1 || e2) throw new Error((e1 || e2).message)
      const file = new Blob([JSON.stringify({
        exported_at: new Date().toISOString(), email: user.email, plans: sessions ?? [], walkthroughs: playbooks ?? [],
        invite_links: invites ?? [], invited_by: invitedBy ?? [],
      }, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = `unstuck-map-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy('')
    }
  }

  async function remove() {
    setAsking(false); setBusy('delete'); setErr('')
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/wayout-delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: '{}',
      })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(out.error || 'That did not go through.')
      clearDraft()
      if (!out.keptLogin) {
        // Signing out closes this page, so the goodbye is shown on the sign-in
        // page. A fresh load, because the sign-out redirect would win otherwise.
        await supabase.auth.signOut().catch(() => {})
        window.location.replace(`${WAYOUT_BASE}/enter?deleted=1`)
        return
      }
      setDone(out)
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy('')
    }
  }

  if (done) {
    return (
      <WayoutShell title="Deleted" home>
        <p className="wayout__q">Your plans are deleted.</p>
        <p className="wayout__lead">
          Every {WAYOUT_NAME} plan, version and walkthrough is gone. Your login still works, because you also use it for your Eliv8 OS business. That was not touched.
        </p>
      </WayoutShell>
    )
  }

  return (
    <WayoutShell title="Your data" wide>
      <div className="wayout__page">
      <p className="wayout__crumb"><Link to={`${WAYOUT_BASE}/plan`}>← Your plan</Link></p>
      <h1 className="wayout__pageh1">Your data</h1>
      <p className="wayout__lead">Everything you have told {WAYOUT_NAME} is yours. Take a copy, or delete it.</p>

      <BillingPanel />

      <section className="wayout__panel">
        <h2>Download a copy</h2>
        <p className="wayout__lead">Your answers, every version of your plan, your walkthroughs and your invite links, in one file.</p>
        <button type="button" className="wayout__btn wayout__btn--quiet wayout__btnauto" onClick={download} disabled={Boolean(busy)}>
          {busy === 'download' ? 'Preparing…' : 'Download my data'}
        </button>
      </section>

      <section className="wayout__panel">
        <h2>Delete everything</h2>
        <p className="wayout__lead">Your plans, versions, notes, walkthroughs and invite links are deleted for good. Any subscription stops right away. This cannot be undone.</p>
        <button type="button" className="wayout__btn wayout__btn--danger wayout__btnauto" onClick={() => setAsking(true)} disabled={Boolean(busy)}>
          {busy === 'delete' ? 'Deleting…' : 'Delete my account'}
        </button>
      </section>

      {err && <p className="wayout__error">{humanError(err)}</p>}
      </div>

      <Confirm
        open={asking}
        title="Delete everything?"
        body="Every plan, version, note and walkthrough is deleted for good. Download a copy first if you might want it."
        yes="Delete it all"
        onYes={remove}
        onNo={() => setAsking(false)}
      />
    </WayoutShell>
  )
}

/**
 * ⭐ 113: the subscription, and the way out of it. Shown only once there is
 * something to show (payments on, or a Stripe customer exists).
 */
function BillingPanel() {
  const [b, setB] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { loadBillingState().then(setB).catch(() => setB(null)) }, [])
  if (!b || (!b.payments_live && !b.has_customer)) return null

  const live = ['active', 'trialing', 'past_due'].includes(b.status)
  let line = 'You do not have the step-by-step help right now. Your plan stays free either way.'
  if (live && b.cancel_at_period_end) line = `Your step-by-step help is cancelled. You keep it until ${billingDate(b.current_period_end)}, and you will not be charged again.`
  else if (b.status === 'past_due') line = 'Your last payment did not go through. Update your card to keep your steps.'
  else if (live) line = `Your step-by-step help renews on ${billingDate(b.current_period_end)}. Cancel any time and you keep it until then.`
  else if (b.has_access && b.free_until) line = `Your steps are free until ${billingDate(b.free_until)}.`
  // 115: a "3 months free" code. Nothing renews and no card is on file.
  else if (b.has_access && b.code_free_until) line = `Your code gives you the steps free until ${billingDate(b.code_free_until)}. No card is on file, so nothing will be charged.`

  async function manage() {
    setBusy(true); setErr('')
    try { await openBillingPortal() } catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <section className="wayout__panel">
      <h2>Your subscription</h2>
      <p className="wayout__lead">{line}</p>
      {b.has_customer && (
        <button type="button" className="wayout__btn wayout__btn--quiet wayout__btnauto" onClick={manage} disabled={busy}>
          {busy ? 'Opening…' : 'Manage or cancel'}
        </button>
      )}
      {err && <p className="wayout__error">{err}</p>}
    </section>
  )
}
