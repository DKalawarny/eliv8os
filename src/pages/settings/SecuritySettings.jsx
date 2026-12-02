import { useEffect, useState } from 'react'
import { twoStepStatus, startTwoStep, checkCode, turnOffTwoStep } from '../../lib/twoStep'

/**
 * Sign-in & security: optional two-step sign-in for the person signed in.
 * It is per person, never forced. Once on, the database refuses a session that
 * has not passed the code (migration 107), so turning it on is real protection.
 */
export default function SecuritySettings() {
  const [status, setStatus] = useState(null)       // { on, factorId } | null while loading
  const [setup, setSetup] = useState(null)         // { factorId, qr, secret } while turning on
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)
  const [confirmOff, setConfirmOff] = useState(false)

  async function load() {
    try { setStatus(await twoStepStatus()) }
    catch { setError('Could not load your sign-in settings. Refresh to try again.') }
  }
  useEffect(() => { load() }, [])

  async function begin() {
    setBusy(true); setError(null); setDone(null)
    try { setSetup(await startTwoStep()); setCode('') }
    catch (e) { setError(e?.message || 'Could not start. Try again.') }
    setBusy(false)
  }

  async function confirm(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      await checkCode(setup.factorId, code)
      setSetup(null); setCode('')
      setDone('Two-step sign-in is on. Next time you sign in, you will be asked for a code.')
      await load()
    } catch {
      setError('That code did not match. Codes change every 30 seconds, so use the one showing now.')
    }
    setBusy(false)
  }

  async function off() {
    setBusy(true); setError(null); setDone(null)
    try {
      await turnOffTwoStep(status.factorId)
      setConfirmOff(false)
      setDone('Two-step sign-in is off. You will sign in with your password only.')
      await load()
    } catch (e) { setError(e?.message || 'Could not turn it off. Try again.') }
    setBusy(false)
  }

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-6">
      <h2 className="text-lg font-semibold text-gray-900">Two-step sign-in</h2>
      <p className="text-sm text-gray-600 mt-1">
        Optional. When it is on, signing in needs your password and a 6-digit code from an
        authenticator app on your phone, such as Microsoft Authenticator or Google Authenticator.
        Someone who learns your password still cannot get in.
      </p>

      {done && <div className="mt-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{done}</div>}
      {error && <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      {!status && !error && <p className="mt-4 text-sm text-gray-500">Loading…</p>}

      {status && !setup && (
        <div className="mt-5 rounded-xl border border-gray-200 bg-gray-50/50 p-4 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-gray-900">{status.on ? 'On' : 'Off'}</p>
            <p className="text-sm text-gray-600">
              {status.on ? 'A code is asked for each time you sign in.' : 'You sign in with your password only.'}
            </p>
          </div>
          {!status.on && (
            <button onClick={begin} disabled={busy}
              className="rounded-lg bg-gray-900 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
              {busy ? 'Starting…' : 'Turn on'}
            </button>
          )}
          {status.on && !confirmOff && (
            <button onClick={() => setConfirmOff(true)} disabled={busy}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800">
              Turn off
            </button>
          )}
          {status.on && confirmOff && (
            <div className="flex gap-2">
              <button onClick={() => setConfirmOff(false)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">Keep it on</button>
              <button onClick={off} disabled={busy}
                className="rounded-lg bg-red-600 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50">
                {busy ? 'Turning off…' : 'Yes, turn off'}
              </button>
            </div>
          )}
        </div>
      )}

      {setup && (
        <form onSubmit={confirm} className="mt-5 rounded-xl border border-gray-200 p-4">
          <p className="text-sm font-semibold text-gray-900">1. Scan this with your authenticator app</p>
          <img src={setup.qr} alt="QR code for your authenticator app" className="mt-3 w-44 h-44 border border-gray-200 rounded-lg bg-white" />
          <p className="text-xs text-gray-500 mt-2">
            Can&rsquo;t scan? Type this key into the app instead:{' '}
            <code className="break-all text-gray-800">{setup.secret}</code>
          </p>
          <p className="text-sm font-semibold text-gray-900 mt-5">2. Type the 6-digit code it shows</p>
          <input
            inputMode="numeric" autoComplete="one-time-code" maxLength={7}
            value={code} onChange={e => setCode(e.target.value)}
            className="mt-2 w-40 rounded-lg border border-gray-300 px-3 py-2 text-lg tracking-widest text-center"
            placeholder="123456" aria-label="6-digit code"
          />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={busy || code.replace(/\D/g, '').length !== 6}
              className="rounded-lg bg-gray-900 text-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
              {busy ? 'Checking…' : 'Turn on two-step'}
            </button>
            <button type="button" onClick={() => { setSetup(null); setError(null) }}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm">Cancel</button>
          </div>
        </form>
      )}

      <p className="text-xs text-gray-500 mt-5">
        This setting is for you only. Each person on your team chooses for themselves.
      </p>
    </div>
  )
}
