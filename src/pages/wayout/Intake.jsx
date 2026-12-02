import { useEffect, useRef, useState } from 'react'
import { step as countStep } from '../../lib/wayout/steps'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import WayoutShell from './WayoutShell'
import { isAnswered, isThin } from '../../lib/wayout/validate'
import { WAYOUT_OPENING, WAYOUT_OPEN, WAYOUT_SCREENS, WAYOUT_TOTAL_SCREENS } from '../../content/wayoutIntake'
import { loadOrCreateSession, saveAnswers, markComplete, reflect, adoptDraftInto } from '../../lib/wayout/session'
import { saveDraft, loadDraft, draftBelongsToSomeoneElse, markHandoff } from '../../lib/wayout/draft'
import { supabase } from '../../lib/supabase'
import { WAYOUT_BASE, timeLine } from '../../lib/wayout/brand'
import { priceShort } from '../../lib/wayout/pricing'
import { Marked } from '../../lib/wayout/marked.jsx'
import { intakeProgress } from '../../lib/wayout/progress'
import { sheetRows } from '../../lib/wayout/planSheet'
import { Answer } from './IntakeAnswer'
import { plainField, groupOf, PART_NAMES } from '../../content/wayoutIntakePlain'
import { tick, buzz } from '../../lib/wayout/feedback'

/**
 * The way out — the opening screen and the six intake screens.
 *
 * ⭐ The order of the questions is the product (see wayoutIntake.js): what
 * can't move, who's affected, what you own, the money, what you'd trade, and
 * only then where you want to end up. Asking the destination first is the
 * pleasant version and it produces a plan nobody can follow.
 */


/** Rough seconds to answer one question of each kind, for "minutes left". */
const SECONDS = { text: 75, shorttext: 15, number: 15, chips: 15, choice: 8, score: 6 }

/**
 * ⚠️ `preview` saves nothing. Dev routes use it, and so does the public practice page
 * (`practice`, /questions-test, 2 Nov 2026), which is the only prod use. It does exactly
 * three things: skips the session load, skips every write, and serves a canned
 * reflection. It changes no rendering at all — the screens, the validation and
 * the field components are the same ones a paying person gets, which is the
 * entire reason it is a prop here rather than a second copy of the intake that
 * would drift from this one within a week.
 */
export default function Intake({ preview = false, previewReflections = null, practice = false }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()

  // step 0 is the opening screen; 1..6 are the intake screens.
  const [step, setStep]         = useState(0)
  const [answers, setAnswers]   = useState({})
  const [session, setSession]   = useState(null)
  const [errors, setErrors]     = useState({})
  // ⭐ "Say a bit more" notes, shown ONCE per field. Asked keys are remembered
  // so the second press of Next always goes through: a nudge, never a wall.
  const [nudges, setNudges]     = useState({})
  const nudged = useRef(new Set())
  const [loading, setLoading]   = useState(!preview)
  const [saving, setSaving]     = useState(false)
  const [loadError, setLoadError] = useState('')

  // Reflections are keyed by the screen they were generated FROM, and rendered
  // on the screen after it. Held in a ref as well as state so the fetch can
  // check for one already in flight without re-running on every render.
  const [reflections, setReflections] = useState({})
  const inFlight = useRef(new Set())

  useEffect(() => {
    if (preview) return undefined
    let cancelled = false

    // ⭐ NO ACCOUNT NEEDED TO ANSWER. Someone signed out works from a local
    // draft and is not asked for anything until the end — a wall in front of a
    // product that has not done anything yet is the worst place to put one.
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled) return
      if (!data?.user) {
        const d = loadDraft()
        // ⚠️ Signed out, so an owned draft cannot be theirs to resume. Belt to
        // the sign-in braces in Enter.jsx: whichever route somebody took to get
        // here, another account's half-finished answers do not open.
        if (draftBelongsToSomeoneElse(null)) {
          navigate(`${WAYOUT_BASE}/start`, { replace: true })
          return
        }
        // ⭐ A COLD ARRIVAL GOES TO THE FRONT DOOR, NOT THE TILL. This screen
        // is the start of the fifteen-minute paid flow; the diagnostic is three
        // minutes, free, and proves something before asking for anything. A
        // stranger landing straight here is being asked for the big commitment
        // by a product that has not yet done a single thing for them.
        //
        // ⚠️ Only when there is genuinely nothing in progress: a draft means
        // they are mid-flow, and `?start=1` is how the diagnostic's own result
        // screen sends people here deliberately, so neither gets bounced.
        if (!d && !params.get('start')) {
          navigate(`${WAYOUT_BASE}/start`, { replace: true })
          return
        }
        if (d) {
          setAnswers(d.answers ?? {})
          /**
           * 🔴🔴 ARRIVING FROM THE DIAGNOSTIC MUST NOT RE-INTRODUCE THE PRODUCT.
           * Daniel, walking the live journey: "i think it needs to be more
           * streamline, it's confusing — the 3 min thing, all the questions
           * should keep going."
           *
           * He is right and it was worse than untidy. Somebody answered six
           * questions, was told "this was the three-minute version", and landed
           * on a SECOND opening screen — new headline, new promise, another box
           * to type in — which reads as arriving at a different product rather
           * than continuing in this one. Their diagnostic answers were already
           * carried across, so step 0 was asking for a commitment they had
           * already made.
           *
           * ⚠️ Only when something was actually carried. A cold `?start=1` with
           * an empty draft still gets the opening screen, because then it really
           * is the beginning.
           */
          const carried = Object.keys(d.answers ?? {}).length > 0
          setStep(carried ? firstUnansweredStep(d.answers) : (d.step ?? 0))
        }
        setLoading(false)
        return
      }
      loadOrCreateSession()
        .then(adoptDraftInto)
        .then(s => {
          if (cancelled) return
          setSession(s)
          setAnswers(s.answers ?? {})
          // ⭐⭐ ?edit=1 IS HOW YOU CHANGE A PLAN. Daniel: "shouldn't they be
          // able to tweak it once registered?" — and the deeper reason he is
          // right is that rebuilding on the SAME answers hands back a different
          // plan for no reason, which quietly says neither one meant anything.
          // A plan should only change when something about the life changed.
          // So the way back in is through the questions, with their own answers
          // already in the boxes.
          /**
           * 🔴🔴 A CHAPTER-2 SESSION BELONGS ON /chapter, AND THIS SENT IT BACK
           * INTO THE SIX SCREENS. Daniel, signing in: "still land here when I
           * log in" — on "Money, plainly", screen four, with empty boxes.
           *
           * It was not the draft and not a leak. `startNextChapter` clears
           * exactly the money answers, so `firstUnansweredStep` correctly found
           * screen four unanswered and correctly resumed there — in the full
           * intake, which is precisely what /chapter exists to replace.
           *
           * ⭐⭐ Chapter.jsx already refuses a chapter-1 session and sends it here.
           * The mirror was missing, so the two screens did not agree about who
           * owns a session and the intake won by being the default landing.
           * ⚠️ A pair of guards has to be written as a pair.
           */
          if ((s.chapter ?? 1) > 1 && s.status !== 'paid') {
            navigate(`${WAYOUT_BASE}/chapter`, { replace: true })
            return
          }
          if (params.get('edit')) setStep(1)
          // A paid session is finished — send them to the plan they bought
          // rather than showing an empty form on top of it.
          else if (s.status === 'paid') navigate(`${WAYOUT_BASE}/plan`, { replace: true })
          /**
           * 🔴🔴 THE DEAD END AT THE END OF THE WHOLE FLOW. Daniel: "when i went
           * to create an account and did that here is where it brought me" — back
           * into the questions, on a screen he had already answered.
           *
           * Somebody signed out answers everything into a local draft, hits the
           * account wall, signs up, and lands on `/plan`. `markComplete` is only
           * called on the branch that HAS a session, and they never had one while
           * answering — so the session stayed `draft`, `/plan` bounced them to the
           * intake, and the intake put them back on a question.
           *
           * ⭐⭐ THE FIX IS TO ASK THE ANSWERS, NOT THE ROUTE. If there is nothing
           * left to ask, there is nothing to show them here — mark it complete and
           * send them to the plan they just finished earning. That is true however
           * they got here, which the draft's step number was not.
           */
          else if (intakeIsComplete(s.answers ?? {})) {
            markComplete(s.id, s.answers)
              .then(() => { if (!cancelled) navigate(`${WAYOUT_BASE}/plan`, { replace: true }) })
              .catch(err => { if (!cancelled) setLoadError(err.message) })
            return
          }
          // Someone part-way through resumes where they stopped rather than
          // re-reading questions they already answered.
          else if (s.answers && Object.keys(s.answers).length > 0) {
            setStep(firstUnansweredStep(s.answers))
          }
        })
        .catch(err => { if (!cancelled) setLoadError(err.message) })
        .finally(() => { if (!cancelled) setLoading(false) })
    })

    return () => { cancelled = true }
  }, [navigate, preview, params])

  const screen = step === 0 ? null : WAYOUT_SCREENS[step - 1]

  /**
   * ⭐⭐ ONE QUESTION AT A TIME (Daniel, 2 Nov 2026: "the intake is super
   * messy", then on the test page "looks way better, apply it"). A STEP is still
   * a whole screen of the old design, and everything that happens per step is
   * unchanged: validation, the save, the draft, the reflection, sign-up at the
   * end. Inside a step, `sub` walks its questions one by one, and a 1 to 10
   * field one item at a time.
   * ⚠️ `pos` remembers which step it belongs to, so a new step always starts at
   * its first question (or its last, coming back) without a flash of the wrong one.
   */
  const [pos, setPos] = useState({ step: 0, sub: 0 })
  const [drawer, setDrawer] = useState(false)
  // The practice page (/questions-test) ends on its own screen; nothing is saved.
  const [practiceDone, setPracticeDone] = useState(false)
  // A part just finished, or their name just given: said once, on the next screen.
  const [moment, setMoment] = useState(null)
  const [bump, setBump] = useState(false)
  const lastCount = useRef(0)
  const items = itemsFor(step, answers)
  const rawSub = pos.step === step ? pos.sub : 0
  const sub = rawSub === 'end' ? items.length - 1 : Math.max(0, Math.min(rawSub, items.length - 1))
  const advanceRef = useRef(null)
  // ⭐ How far people get (steps.js): part × 100 + card, so 305 = part 3, card 6.
  useEffect(() => { if (!preview) countStep('intake_card', step * 100 + sub) }, [step, sub, preview])

  // 🔴 EVERY ADVANCE LANDED WHEREVER THE LAST ONE ENDED. These screens are long
  // enough to scroll, and React keeps the scroll position across a state
  // change, so pressing Next at the bottom of screen three dropped you at the
  // bottom of screen four — past the question you were being asked. The app
  // shell has ScrollToTopOnNavigate for route changes; this is a step change
  // inside one route, so nothing was watching it.
  //
  // ⚠️ 'instant', not smooth: a half-second scroll animation between every
  // question reads as the page fighting you.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [step])

  function setValue(key, value) {
    setAnswers(a => {
      const next = { ...a, [key]: value }
      // 🔴 A hidden answer was still sent. Found 10 Oct on a real plan: somebody
      // tapped two goals, picked "More time" as the one for this year, then
      // untapped it. The follow-up disappeared and its answer stayed, and the
      // plan is told that answer decides its direction.
      if (key === 'goalType' && !(Array.isArray(value) && value.length > 1)) delete next.goalFirst
      return next
    })
    // Clear the inline error the moment they answer, rather than making them
    // press Next again to find out they fixed it.
    setErrors(e => (e[key] ? { ...e, [key]: undefined } : e))
    setNudges(n => (n[key] && !isThin({ nudge: true }, value) ? { ...n, [key]: undefined } : n))
  }

  /** The thin answers on this step not yet nudged. Marks them asked. */
  function nudgeThin(fields) {
    const thin = {}
    for (const f of fields) {
      if (!nudged.current.has(f.key) && isThin(f, answers[f.key])) thin[f.key] = f.nudgeMessage
    }
    for (const k of Object.keys(thin)) nudged.current.add(k)
    setNudges(thin)
    return Object.keys(thin).length > 0
  }

  /**
   * Kick off the reflection for the screen just completed.
   *
   * ⭐ Fire-and-forget, deliberately. It runs while the person is reading the
   * next question, so by the time they look up it is usually there — and if it
   * never arrives, nothing waited on it. Blocking Next on a model call would
   * put a spinner between every screen of a fifteen-minute form.
   */
  function kickOffReflection(fromScreen) {
    if (!fromScreen?.reflectAfter) return
    if (inFlight.current.has(fromScreen.id)) return
    inFlight.current.add(fromScreen.id)

    const screenAnswers = Object.fromEntries(
      fromScreen.fields
        .map(f => [f.key, answers[f.key]])
        .filter(([, v]) => v != null && v !== ''),
    )

    if (preview) {
      // ⚠️ The sample copy is passed IN, not written here. Left inline it ended
      // up in the production Intake chunk — unreachable, since nothing sets
      // `preview` in a prod build, but sample text has no business riding along
      // in the component a paying person loads.
      const text = previewReflections?.[fromScreen.id]
      if (text) setTimeout(() => setReflections(r => ({ ...r, [fromScreen.id]: text })), 600)
      return
    }

    // ⚠️ Reflections need an account — the function refuses an anonymous call,
    // and every screen of the signed-out path was firing one into a 401.
    if (!session) return
    reflect(screenAnswers)
      .then(text => { if (text) setReflections(r => ({ ...r, [fromScreen.id]: text })) })
      .catch(() => { /* reflect() already swallows; nothing to show either way */ })
  }

  async function next() {
    if (step === 0) {
      const f = WAYOUT_OPENING.field
      if (!isAnswered(f, answers[f.key])) {
        setErrors({ [f.key]: f.emptyMessage })
        return
      }
      if (!preview) {
        if (session) {
          setSaving(true)
          try { await saveAnswers(session.id, answers) } catch { /* saved again next step */ }
          setSaving(false)
        } else {
          saveDraft(answers, 1)
        }
      }
      setStep(1)
      return
    }

    // 🔴 `screen` IS UNDEFINED ON THE OPEN-BOX STEP — it is step 7 of a
    // six-screen array. This loop ran unconditionally and threw before reaching
    // the navigation, so "See the plan" never worked for anybody, and the crash
    // was silent: a TypeError in a click handler just does nothing visible.
    if (screen) {
      const missing = {}
      for (const f of visibleFields(screen, answers)) {
        if (!isAnswered(f, answers[f.key])) missing[f.key] = f.emptyMessage ?? 'Add an answer.'
      }
      if (Object.keys(missing).length) { setErrors(missing); return }
      if (nudgeThin(visibleFields(screen, answers))) return
      kickOffReflection(screen)
    } else if (step > WAYOUT_TOTAL_SCREENS) {
      const f = WAYOUT_OPEN.field
      if (!isAnswered(f, answers[f.key])) { setErrors({ [f.key]: f.emptyMessage }); return }
      if (nudgeThin([f])) return
    }

    if (preview) {
      if (step > WAYOUT_TOTAL_SCREENS) {
        if (practice) { setPracticeDone(true); return }
        navigate(`${WAYOUT_BASE}/preview`); return
      }
      setStep(step + 1)
      return
    }

    // ── No account yet ──────────────────────────────────────────────────
    // 🔴 THE WALL MOVED TO THE END. They answer everything as a stranger, and
    // are only asked for an account at the point where they can see what they
    // would be keeping. Nothing is lost by saying no — the draft is still here.
    if (!session) {
      if (step > WAYOUT_TOTAL_SCREENS) {
        saveDraft(answers, step)
        markHandoff()
        countStep('intake_wall')
        navigate(`${WAYOUT_BASE}/enter?next=${encodeURIComponent(`${WAYOUT_BASE}/plan`)}`)
        return
      }
      saveDraft(answers, step + 1)
      setStep(step + 1)
      return
    }

    setSaving(true)
    try {
      if (step > WAYOUT_TOTAL_SCREENS) {
        await markComplete(session.id, answers)
        // ⚠️ `rebuild` is what tells the plan their answers moved. Without it a
        // stored map that still passes the contract renders untouched and they
        // would walk every question to see the same plan — which is exactly
        // what happened to Daniel this morning, one layer up.
        navigate(`${WAYOUT_BASE}/plan${params.get('edit') ? '?rebuild=1' : ''}`)
        return
      }
      await saveAnswers(session.id, answers)
      setStep(step + 1)
    } catch (err) {
      setErrors({ _save: err.message })
    } finally {
      setSaving(false)
    }
  }

  function back() {
    setErrors({})
    setNudges({})
    setStep(s => Math.max(0, s - 1))
  }

  /** Next screen in this step, or the step's own Next on its last one. */
  function advance() {
    const card = items[sub]
    if (!card) return next()
    const isScore = card.fields[0].kind === 'score'
    const lastOfScore = !isScore || card.item === card.fields[0].options.length - 1
    if (lastOfScore) {
      const missing = {}
      for (const f of card.fields) if (!isAnswered(f, answers[f.key])) missing[f.key] = f.emptyMessage ?? 'Add an answer.'
      if (Object.keys(missing).length) { setErrors(missing); return }
      const thin = {}
      for (const f of card.fields) {
        if (!nudged.current.has(f.key) && isThin(f, answers[f.key])) { nudged.current.add(f.key); thin[f.key] = f.nudgeMessage }
      }
      if (Object.keys(thin).length) { setNudges(thin); return }
    }
    setErrors({}); setNudges({})
    if (sub < items.length - 1) {
      // ⚠️ Saved on every screen, not only at the end of a part, because the
      // page says "Saved as you go" and that has to be true halfway through one.
      if (!preview) {
        if (session) saveAnswers(session.id, answers).catch(() => { /* saved again at the end of the part */ })
        else saveDraft(answers, step)
      }
      setPos({ step, sub: sub + 1 })
      return
    }
    next()
  }
  // ⭐ A finished part is marked as it happens: "Your money, done", with the tick.
  // Their name, the screen after they give it. Each shows once, then fades.
  const lastStep = useRef(step)
  useEffect(() => {
    const prevStep = lastStep.current
    lastStep.current = step
    if (step <= prevStep || prevStep < 1 || prevStep > PART_NAMES.length) return
    const name = String(answers.name ?? '').trim().split(/\s+/)[0]
    const justNamed = name && WAYOUT_SCREENS[prevStep - 1]?.fields.some(x => x.key === 'name')
    // It belongs to the first screen of the new part; moving on hides it.
    setMoment({ step, text: justNamed ? `Nice to meet you, ${name}. ${PART_NAMES[prevStep - 1]}, done.` : `${PART_NAMES[prevStep - 1]}, done.` })
    tick()
    const t = setTimeout(() => setMoment(null), 3200)
    return () => clearTimeout(t)
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  // The plan button pops when something new lands on it.
  const sheetCount = sheetRows(answers, step).length
  useEffect(() => {
    if (sheetCount > lastCount.current) { setBump(true); const t = setTimeout(() => setBump(false), 500); lastCount.current = sheetCount; return () => clearTimeout(t) }
    lastCount.current = sheetCount
    return undefined
  }, [sheetCount])

  // A tap on a choice moves on after a beat; by then the answer is in state,
  // so the timer calls the newest advance, not the one from before the tap.
  useEffect(() => { advanceRef.current = advance })

  // The screen just tapped, which moves on by itself. Its Next stays hidden, so
  // nobody can press it on top of the automatic one and skip a question.
  const [picked, setPicked] = useState(null)

  /** Optional questions and single 1 to 10 items can be passed over. */
  function skip() {
    setErrors({}); setNudges({})
    if (sub < items.length - 1) { setPos({ step, sub: sub + 1 }); return }
    next()
  }

  function goBack() {
    setErrors({}); setNudges({}); setPicked(null)
    if (sub > 0) { setPos({ step, sub: sub - 1 }); return }
    if (step === 0) return
    setPos({ step: step - 1, sub: 'end' })
    back()
  }

  if (loading) {
    return <WayoutShell><p className="wayout__lead">One moment.</p></WayoutShell>
  }

  if (loadError) {
    return (
      <WayoutShell>
        <p className="wayout__q">That didn’t load.</p>
        <p className="wayout__lead">{loadError}</p>
        <button className="wayout__btn" onClick={() => window.location.reload()}>Try again</button>
      </WayoutShell>
    )
  }

  if (practiceDone) {
    return (
      <WayoutShell wide>
        <div className="wayout__q2">
          <div className="wayout__q2screen wayout__q2end">
            <div className="wayout__q2burst" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </div>
            <h1>That’s everything{answers.name ? `, ${answers.name}` : ''}.</h1>
            <p className="wayout__q2hint">On the real page this is where you sign up and your plan gets built. This was the practice page, so nothing was saved.</p>
          </div>
        </div>
      </WayoutShell>
    )
  }

  // ── The question on screen ──────────────────────────────────────────────
  const sheet = sheetRows(answers, step)
  const card = items[sub]
  const f = card.fields[0]
  const group = card.fields.length > 1
  const isOpening = step === 0
  const isOpen = step > WAYOUT_TOTAL_SCREENS
  // The reflection written from the PREVIOUS screen, shown on this screen's first question.
  const prev = WAYOUT_SCREENS[step - 2]
  const reflection = !isOpening && sub === 0 && prev ? reflections[prev.id] : null
  const from = parseFloat(intakeProgress(step)), to = parseFloat(intakeProgress(step + 1))
  const progress = `${Math.min(100, from + (to - from) * (sub / Math.max(1, items.length)))}%`
  // A single tap answers and moves on only when it is the only question on screen.
  const autoMoves = !group && (f.kind === 'choice' || f.kind === 'score')
  const screenKey = `${step}:${sub}`
  const answeredBefore = f.kind === 'choice' && picked !== screenKey && isAnswered(f, answers[f.key])
  const allOptional = card.fields.every(x => !x.required)
  // ⭐ How close the end is. People keep going when they can see it.
  // ⚠️ Weighted: a written answer takes far longer than a tap, and "1 minute
  // left" on a screen asking for a paragraph would be the page lying.
  const cardsLeft = [...items.slice(sub), ...Array.from({ length: Math.max(0, WAYOUT_TOTAL_SCREENS + 1 - step) }, (_, i) => itemsFor(step + 1 + i, answers)).flat()]
  const secondsLeft = cardsLeft.reduce((t, c) => t + c.fields.reduce((u, x) => u + (SECONDS[x.kind] ?? 20), 0), 0)
  const minutesLeft = Math.max(1, Math.round(secondsLeft / 60))
  const where = isOpening ? null : isOpen ? 'Last question' : `Part ${step} of ${WAYOUT_TOTAL_SCREENS} · about ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'} left`
  const cta = isOpening ? WAYOUT_OPENING.cta : isOpen ? WAYOUT_OPEN.cta : 'Next'

  return (
    <WayoutShell wide signIn={isOpening}>
      <div className="wayout__q2">
        {practice && <p className="wayout__q2test">Practice page · nothing is saved</p>}
        <div className="wayout__q2top">
          <button type="button" className="wayout__q2back" onClick={goBack} disabled={isOpening} aria-label="Back">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <div className="wayout__q2bar" aria-hidden="true"><i style={{ width: progress }} /></div>
          {/* ⭐ The plan being built as they go (Daniel: "so they are enticed to see
              the outcome"), now a button rather than a third of the screen. */}
          <button type="button" className={`wayout__q2pill${bump ? ' is-bump' : ''}`} onClick={() => setDrawer(true)}>Your plan <b>{sheet.length}</b></button>
        </div>
        {where && <p className="wayout__q2where">{where}</p>}
        {moment && moment.step === step && sub === 0 && <p className="wayout__q2moment" role="status"><b aria-hidden="true">✓</b> {moment.text}</p>}

        <div className="wayout__q2screen" key={`${step}:${sub}`}>
          {reflection && <p className="wayout__q2reflect">{reflection}</p>}
          {isOpening ? (
            <>
              <h1><Marked text={WAYOUT_OPENING.headline} highlight={WAYOUT_OPENING.highlight} /></h1>
              <p className="wayout__q2hint">{WAYOUT_OPENING.lead}</p>
              <p className="wayout__q2label">{f.label}</p>
            </>
          ) : (
            <>
              {/* A shared screen's title already says the topic. */}
              {!card.title && <p className="wayout__q2kicker">{f.kicker}</p>}
              <h1>{card.title ?? f.labelFor?.(answers) ?? f.label}</h1>
            </>
          )}
          {card.intro && <p className="wayout__q2hint">{card.intro}</p>}
          {!group && f.hint && <p className="wayout__q2hint">{f.hint}</p>}
          {(answers._carried ?? []).includes(f.key) && (
            <p className="wayout__q2carried">From your first answers. Add anything they missed.</p>
          )}
          {card.fields.map((x, i) => (
            <div key={x.key} className={group ? 'wayout__q2part' : undefined}>
              {/* On a shared screen each question gets its own small heading,
                  except the first when it is already the screen's heading. */}
              {group && (card.title || i > 0) && <h2 className="wayout__q2sub">{x.labelFor?.(answers) ?? x.label}</h2>}
              {group && x.hint && <p className="wayout__q2hint is-sub">{x.hint}</p>}
              <Answer field={x} item={card.item} value={answers[x.key]} set={v => setValue(x.key, v)} region={answers.region}
                onPick={autoMoves ? () => { setPicked(screenKey); tick(); buzz(); setTimeout(() => advanceRef.current?.(), 260) } : () => buzz()}
                onEnter={advance} compact={group} focus={i === 0} />
              {errors[x.key] && <p className="wayout__q2err" role="alert">{errors[x.key]}</p>}
              {nudges[x.key] && <p className="wayout__q2nudge" role="status">{nudges[x.key]}</p>}
            </div>
          ))}
          {errors._save && <p className="wayout__q2err" role="alert">{errors._save}</p>}
        </div>

        <div className="wayout__q2acts">
          {/* ⭐ An answer already there needs a way on. Without it, somebody editing
              had to tap their own green answer again (Daniel, 1 Dec 2026). */}
          {(!autoMoves || answeredBefore) && (
            <button type="button" className="wayout__q2go" onClick={() => { if (!isOpening) tick(); advance() }} disabled={saving}>{cta}</button>
          )}
          {(allOptional || f.kind === 'score') && (
            <button type="button" className="wayout__q2skip" onClick={skip} disabled={saving}>{f.kind === 'score' ? 'Skip this one' : 'Skip'}</button>
          )}
          {isOpening && <p className="wayout__q2fine">{timeLine()} {priceShort()}</p>}
          {/* ⭐ True on every path: a draft before sign-up, the session after. */}
          {!isOpening && !practice && <p className="wayout__q2fine">Saved as you go. Leave and come back any time.</p>}
        </div>
      </div>

      {drawer && createPortal(
        <div className="wayout__pportal wayout__q2portal">
          <div className="wayout__q2scrim" onClick={() => setDrawer(false)} />
          <aside className="wayout__q2drawer" aria-label="Your plan so far">
            <button type="button" className="wayout__q2close" onClick={() => setDrawer(false)}>Close</button>
            <h2>Your plan so far</h2>
            <p className="wayout__q2hint">Built from your answers. Your three moves are written when you finish.</p>
            {sheet.length ? sheet.map(r => (
              <div key={r.label} className="wayout__q2row">
                <b>{r.label}</b>
                {r.text ? <p className={r.hand ? 'is-hand' : ''}>{r.text}</p> : null}
                {r.items?.length ? <p>{r.items.join(', ')}</p> : null}
              </div>
            )) : <p className="wayout__q2hint">Nothing yet. It fills in as you answer.</p>}
            {/* ⭐ What it is all for, still to come. */}
            <div className="wayout__q2moves">
              {[1, 2, 3].map(n => (
                <div key={n} className="wayout__q2move"><b>Move {n}</b><span>Written when you finish</span></div>
              ))}
            </div>
          </aside>
        </div>,
        document.body,
      )}
    </WayoutShell>
  )
}

/** The screens of one step, in order: hidden questions left out, plain
 *  wording on, quick related questions sharing a screen (GROUPS), and each
 *  1 to 10 item of an older score field its own screen. */
function itemsFor(step, answers) {
  const fields = (step === 0 ? [WAYOUT_OPENING.field]
    : step > WAYOUT_TOTAL_SCREENS ? [WAYOUT_OPEN.field]
    : visibleFields(WAYOUT_SCREENS[step - 1], answers)).map(plainField)
  const cards = []
  const done = new Set()
  for (const f of fields) {
    if (done.has(f.key)) continue
    if (f.kind === 'score') { f.options.forEach((_, i) => cards.push({ fields: [f], item: i })); continue }
    const g = groupOf(f.key)
    const members = g ? fields.filter(x => g.keys.includes(x.key)) : [f]
    members.forEach(x => done.add(x.key))
    cards.push({ fields: members, title: members.length > 1 ? g?.title : null, intro: g?.intro ?? null })
  }
  return cards
}

/**
 * Where to drop someone resuming a draft.
 *
 * ⚠️ The first screen with a REQUIRED field unanswered, not the last screen
 * with anything on it. Someone who skipped an optional free text on screen two
 * and filled in screen three should not be sent back to two.
 */
/**
 * 🔴 THE FIELDS ACTUALLY ON SCREEN, WHICH IS NOT THE SAME AS THE FIELDS DEFINED.
 *
 * Every place that walks a screen's fields must walk THIS, not `screen.fields`.
 * A hidden field that is also required would block the form with an error
 * rendered nowhere — the button does nothing, no message appears, and there is
 * no way for the person to find out why. None of today's five conditionals are
 * required, so this is a guard against the next one rather than a live bug.
 */
function visibleFields(screen, answers) {
  return (screen?.fields ?? []).filter(f => !f.showIf || f.showIf(answers))
}

/**
 * 🔴🔴 THIS RETURNED THE LAST SCREEN WHEN EVERY SCREEN WAS ANSWERED, and that
 * off-by-one is half of the worst bug in the product: somebody finished all the
 * questions, was asked to make an account, made one — and was dropped back onto
 * a question they had already answered.
 *
 * ⭐ Past the last screen is `WAYOUT_TOTAL_SCREENS + 1`, which is the open box.
 * Returning `WAYOUT_TOTAL_SCREENS` means "go and read screen six again".
 */
function firstUnansweredStep(answers) {
  for (let i = 0; i < WAYOUT_SCREENS.length; i++) {
    const unanswered = visibleFields(WAYOUT_SCREENS[i], answers)
      .some(f => !isAnswered(f, answers[f.key]))
    if (unanswered) return i + 1
  }
  return WAYOUT_TOTAL_SCREENS + 1
}

/** Every screen answered AND the open box written. Nothing left to ask. */
function intakeIsComplete(answers) {
  return firstUnansweredStep(answers) > WAYOUT_TOTAL_SCREENS
    && isAnswered(WAYOUT_OPEN.field, answers[WAYOUT_OPEN.field.key])
}
