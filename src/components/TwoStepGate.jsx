import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../hooks/useAuth'
import { needsCode, twoStepStatus, checkCode } from '../lib/twoStep'

/**
 * Asks for the authenticator code when this person has two-step on and this
 * session has not passed it yet. It sits inside every signed-in guard
 * (RequireAuth, RequireSession, RequireWayout) so no door skips it.
 *
 * ⚠️ Deliberately plain and unbranded: the same account can sign in to Eliv8 OS
 * and to Unstuck Map, and this screen must read right on both.
 * 🔴 The lock is the database (migration 107), not this screen.
 */
export default function TwoStepGate({ children }) {
  const { session } = useAuth()
  const [state, setState] = useState('checking') // checking | ok | code
  const [factorId, setFactorId] = useState(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  const token = session?.access_token
  useEffect(() => {
    let live = true
    ;(async () => {
      if (!token) { live && setState('ok'); return }
      const owe = await needsCode()
      if (!live) return
      if (!owe) { setState('ok'); return }
      try {
        const { factorId: id } = await twoStepStatus()
        if (!live) return
        setFactorId(id)
        setState(id ? 'code' : 'ok')
      } catch { live && setState('code') }
    })()
    return () => { live = false }
  }, [token])

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      await checkCode(factorId, code)
      setState('ok')
    } catch {
      setError('That code did not work. Codes change every 30 seconds, so try the one showing now.')
    }
    setBusy(false)
  }

  if (state === 'ok') return children
  if (state === 'checking') {
    return <div className="min-h-screen flex items-center justify-center text-sm text-gray-500">Loading…</div>
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-6 bg-gray-50">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-gray-900">Enter your code</h1>
        <p className="text-sm text-gray-600 mt-1">
          Two-step sign-in is on for this account. Open your authenticator app and type the 6-digit code.
        </p>
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={e => setCode(e.target.value)}
          className="mt-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-lg tracking-widest text-center"
          placeholder="123456"
          aria-label="6-digit code"
        />
        {error && <p className="text-sm text-red-700 mt-2">{error}</p>}
        <button
          type="submit"
          disabled={busy || code.replace(/\D/g, '').length !== 6}
          className="mt-4 w-full rounded-lg bg-gray-900 text-white py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          {busy ? 'Checking…' : 'Continue'}
        </button>
        <button
          type="button"
          onClick={() => supabase.auth.signOut()}
          className="mt-3 w-full text-sm text-gray-500 hover:text-gray-800"
        >
          Sign out
        </button>
        <p className="text-xs text-gray-500 mt-4">
          Lost your phone? Email support@eliv8os.com from this account's address and we will help you back in.
        </p>
      </form>
    </div>
  )
}
