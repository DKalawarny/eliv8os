import { captchaToken, captchaMessage } from '../lib/captcha'
import { useState } from 'react'
import { trackSiteEvent } from '../lib/siteEvents'
import { Link, useNavigate } from 'react-router-dom'
import { Helmet } from 'react-helmet-async'
import { supabase } from '../lib/supabase'
import { SITE_URL, SITE_NAME } from '../lib/seo'
import { TRIAL_DAYS, SHOW_PUBLIC_PRICE } from '../lib/pricing'
import { parkPendingAcceptance } from '../lib/terms'
import Wordmark from '../components/brand/Wordmark'
import { MIN_PASSWORD_LENGTH } from '../lib/passwordRules'

/**
 * Signup — mirror of Login's split-screen, but the brand-side copy flips
 * to future-orientation. Login is "welcome back," signup is "the start."
 *
 * SEO posture: noindex. The conversion path is Landing/Pricing → Signup,
 * not direct search. Indexing the signup form adds nothing and dilutes
 * the marketing pages' SERP authority.
 */
export default function Signup() {
  const navigate = useNavigate()
  const [email, setEmail]           = useState('')
  const [password, setPassword]     = useState('')
  const [error, setError]           = useState(null)
  const [loading, setLoading]       = useState(false)
  const [confirmSent, setConfirmSent] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  // Required. Blocks submit until ticked — see the note on the checkbox JSX.
  const [agreed, setAgreed] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    // 🔴 11 Oct 2026: the button used to sit greyed out with no reason given,
    // and the box that unlocked it was BELOW it. Daniel, testing it himself:
    // "nope still cant". The button now always works and says what is missing.
    if (!email.trim()) return setError('Enter your email address.')
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Your password needs at least ${MIN_PASSWORD_LENGTH} characters. It has ${password.length}.`)
    if (!agreed) return setError('Tick the box above to accept the pilot agreement, then create your account.')
    setLoading(true)
    setError(null)

    // Park the acceptance BEFORE the network call.
    //
    // ⚠️ Supabase email confirmation returns a user with NO session, so we
    // cannot write the acceptance row here — the insert would fail RLS with
    // auth.uid() null. TermsGate flushes this on the first authenticated load
    // and keeps this timestamp, which is the moment they actually agreed.
    parkPendingAcceptance()

    const { data, error } = await supabase.auth.signUp({ email, password, options: { captchaToken: await captchaToken() } })
    if (!error) trackSiteEvent('signup_done')
    if (error) {
      setError(captchaMessage(error.message))
    } else if (data.session) {
      navigate('/onboarding')
    } else {
      // Email confirmation required — show "check your email" state
      setConfirmSent(true)
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <Helmet>
        <title>{SHOW_PUBLIC_PRICE ? 'Start your free trial' : 'Start free, private pilot'} — {SITE_NAME}</title>
        <link rel="canonical" href={`${SITE_URL}/signup`} />
        <meta name="robots" content="noindex, nofollow" />
        <meta name="description" content={SHOW_PUBLIC_PRICE
          ? `Start your ${TRIAL_DAYS}-day free trial of Eliv8 OS, an advisor that reads your actual numbers. No credit card required.`
          : 'Eliv8 OS is in private pilot and free to use, an advisor that reads your actual numbers. No credit card required.'} />
      </Helmet>

      {/* ── Left brand panel ─────────────────────────────────────────── */}
      <div className="relative md:w-1/2 bg-ink-900 overflow-hidden flex items-center justify-center px-8 py-12 md:py-16">
        <div
          className="absolute -top-20 -left-20 w-96 h-96 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(245,158,11,0.18) 0%, transparent 70%)' }}
        />
        <div
          className="absolute bottom-0 right-0 w-80 h-80 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(217,119,6,0.10) 0%, transparent 70%)' }}
        />
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage: `linear-gradient(rgba(255,255,255,0.02) 1px, transparent 1px),
                              linear-gradient(90deg, rgba(255,255,255,0.02) 1px, transparent 1px)`,
            backgroundSize: '48px 48px',
          }}
        />

        <div className="relative max-w-md">
          <Link to="/" className="inline-block mb-10">
            <Wordmark tone="dark" size={26} />
          </Link>

          <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight leading-tight mb-4">
            Stop carrying this alone.
          </h1>

          <p className="text-ink-300 text-sm leading-relaxed mb-10 max-w-sm">
            Owners have plenty of people who need answers from them and almost nobody to ask. Solomon, your advisor, reads your real numbers, remembers what you decided and why, and argues the hard calls both ways.
          </p>

          <div className="space-y-3 max-w-sm">
            <TrustRow text={SHOW_PUBLIC_PRICE ? `${TRIAL_DAYS}-day free trial, no card required` : 'Free while in private pilot, no card required'} />
            <TrustRow text="A roadmap built from your answers, not a template" />
            <TrustRow text="Nothing is charged, and you will be told before that changes" />
          </div>
        </div>
      </div>

      {/* ── Right form panel ─────────────────────────────────────────── */}
      <div className="md:w-1/2 bg-ink-50 flex items-center justify-center px-6 py-12 md:py-16">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-bold text-ink-900 mb-1 tracking-tight">
            Create your account
          </h2>
          <p className="text-sm text-ink-500 mb-8">
            {SHOW_PUBLIC_PRICE ? `Two fields, then ${TRIAL_DAYS} days to decide.` : 'Two fields. Free while we are in private pilot.'}
          </p>

          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-widest text-ink-500 mb-2">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@company.com"
                autoComplete="email"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-widest text-ink-500 mb-2">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={`Min. ${MIN_PASSWORD_LENGTH} characters`}
                  autoComplete="new-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600 text-xs font-medium"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              <p className={`text-xs mt-1.5 ${password.length > 0 && password.length < MIN_PASSWORD_LENGTH ? 'text-red-600 font-medium' : 'text-ink-500'}`}>
                {password.length > 0 && password.length < MIN_PASSWORD_LENGTH
                  ? `At least ${MIN_PASSWORD_LENGTH} characters. ${MIN_PASSWORD_LENGTH - password.length} more to go.`
                  : `At least ${MIN_PASSWORD_LENGTH} characters. Mixing letters and numbers makes it stronger.`}
              </p>
            </div>

            {confirmSent && (
              <div className="rounded-xl bg-green-50 border border-green-200 px-5 py-5 text-center">
                <p className="text-2xl mb-2">✉️</p>
                <p className="text-sm font-semibold text-green-800 mb-1">Check your email</p>
                <p className="text-xs text-green-700 leading-relaxed">
                  We sent a confirmation link to <strong>{email}</strong>. Click it to activate your account, then come back and sign in.
                </p>
              </div>
            )}

            {/* ⚠️ This replaced the sentence "By creating an account you agree
                to our terms." — which linked to nothing, because no terms
                existed. Asserting an agreement that cannot be produced is
                worse than asking plainly, so now it is a real checkbox with a
                real link and a recorded acceptance.

                It is also no longer claiming the trial auto-converts. Nothing
                is charged during the pilot and no card is collected, so that
                sentence described a thing that could not happen. */}
            <label className="flex items-start gap-3 cursor-pointer rounded-lg border border-ink-200 bg-white px-3.5 py-3">
              <input
                type="checkbox"
                checked={agreed}
                onChange={e => setAgreed(e.target.checked)}
                className="mt-0.5 w-5 h-5 flex-shrink-0 accent-brand-600"
              />
              <span className="text-[13px] text-ink-700 leading-relaxed">
                I accept the{' '}
                <Link to="/terms" target="_blank" rel="noopener noreferrer" className="text-brand-600 font-semibold underline underline-offset-2">
                  pilot agreement
                </Link>
                : Eliv8 OS is in private pilot, Solomon gives business
                thinking rather than professional advice, and the decisions
                stay mine.
              </span>
            </label>

            {!confirmSent && error && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            )}

            {!confirmSent && (
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-gold-gradient text-white rounded-lg px-4 py-3 text-sm font-bold tracking-wide disabled:opacity-50 disabled:cursor-not-allowed glow-gold-sm hover:glow-gold transition-all duration-200"
            >
              {loading ? 'Creating your account…' : (SHOW_PUBLIC_PRICE ? 'Start my free trial →' : 'Create my account →')}
            </button>
            )}

            <p className="text-[11px] text-ink-400 text-center leading-relaxed">
              Free while in pilot. No card, and nothing is charged.
            </p>
          </form>

          <p className="mt-8 text-sm text-ink-500 text-center">
            Already have an account?{' '}
            <Link to="/login" className="text-brand-600 hover:text-brand-700 font-semibold">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}

// ----------------------------------------------------------------------------

function TrustRow({ text }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex-shrink-0 w-5 h-5 rounded-full bg-brand-500/20 border border-brand-500/40 flex items-center justify-center mt-0.5">
        <span className="text-brand-300 text-xs leading-none">✓</span>
      </span>
      <span className="text-ink-300 text-sm leading-relaxed">{text}</span>
    </div>
  )
}
