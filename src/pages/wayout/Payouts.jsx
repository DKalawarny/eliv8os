import { useCallback, useEffect, useState } from 'react'
import WayoutShell from './WayoutShell'
import { supabase } from '../../lib/supabase'

/**
 * ⭐ DANIEL'S PAYOUTS PAGE (migration 113). Who is owed their 20%, in which
 * currency, and a button to record an Interac e-Transfer once it is sent.
 *
 * ⚠️ Gated in the database, not here: wayout_admin_payouts() refuses anyone
 * not in wayout_admins, so this page shows nothing to anyone else.
 * ⚠️ "Mark as sent" only records. The money moves in the bank app.
 *
 * Rules on the page:
 *   - Ready = earned, older than 30 days, not paid yet. Payouts from $25.
 *   - Paid this year feeds the T4A: Canada needs a slip once one person is
 *     paid C$500 or more in a calendar year. Flagged from C$400.
 */
const MIN_PAYOUT = 2500
const T4A_LINE = 50000
const T4A_WARN = 40000

const money = (c, cur) => `${cur === 'cad' ? 'C$' : cur === 'usd' ? 'US$' : `${String(cur).toUpperCase()} `}${(c / 100).toFixed(2)}`

export default function Payouts() {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [refs, setRefs] = useState({})

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('wayout_admin_payouts')
    if (error) { setErr(/not allowed/.test(error.message) ? 'This page is only for the account that runs Unstuck Map.' : error.message); return }
    setData(data)
  }, [])
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t) }, [load])

  async function markSent(p) {
    const key = `${p.inviter_id}:${p.currency}`
    setBusy(key); setErr('')
    const { error } = await supabase.rpc('wayout_admin_mark_paid', {
      p_inviter: p.inviter_id, p_currency: p.currency, p_reference: refs[key] ?? '',
    })
    setBusy('')
    if (error) { setErr(error.message); return }
    load()
  }

  const people = data?.people ?? []
  return (
    <WayoutShell title="Payouts" wide>
      <div className="wayout__page">
        <h1>Invite payouts</h1>
        <p className="wayout__lead">
          Send each person their ready amount by Interac e-Transfer to the email shown, then press Mark as sent.
          Shares wait 30 days after the friend pays before they are ready.
        </p>
        {data && !data.payouts_live && (
          <p className="wayout__offerfine"><b>Payouts are off</b> until the lawyer has read the invite terms. Shares are still being recorded.</p>
        )}
        {err && <p className="wayout__path-err" role="alert">{err}</p>}
        {data && people.length === 0 && <p className="wayout__lead">Nobody has earned a share yet.</p>}
        {people.length > 0 && (
          <table className="wayout__payouts">
            <thead>
              <tr><th>Person</th><th>Friends</th><th>Ready</th><th>Waiting</th><th>Paid this year</th><th /></tr>
            </thead>
            <tbody>
              {people.map(p => {
                const key = `${p.inviter_id}:${p.currency}`
                const canPay = data.payouts_live && p.ready_cents >= MIN_PAYOUT
                const t4a = p.currency === 'cad' && p.year_paid_cents + p.ready_cents >= T4A_WARN
                return (
                  <tr key={key}>
                    <td>{p.name || 'No name'}<br /><small>{p.email}</small></td>
                    <td>{p.friends}</td>
                    <td><b>{money(p.ready_cents, p.currency)}</b>{p.ready_cents > 0 && p.ready_cents < MIN_PAYOUT && <><br /><small>under $25, carries over</small></>}</td>
                    <td>{money(p.waiting_cents, p.currency)}</td>
                    <td>{money(p.year_paid_cents, p.currency)}{t4a && <><br /><small><b>{p.year_paid_cents + p.ready_cents >= T4A_LINE ? 'T4A needed this year' : 'Near the T4A line (C$500)'}</b></small></>}</td>
                    <td>
                      {canPay && (
                        <>
                          <input
                            aria-label="e-Transfer reference"
                            placeholder="e-Transfer reference (optional)"
                            value={refs[key] ?? ''}
                            onChange={e => setRefs(r => ({ ...r, [key]: e.target.value }))}
                          />
                          <button className="wayout__btn" disabled={busy === key} onClick={() => markSent(p)}>
                            {busy === key ? 'Saving…' : `Mark ${money(p.ready_cents, p.currency)} as sent`}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </WayoutShell>
  )
}
