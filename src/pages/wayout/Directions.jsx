import { useState } from 'react'
import WayoutShell from './WayoutShell'
import { ALL, chosenKeys } from '../../lib/wayout/directions'

/**
 * ⭐⭐ WHICH WAY SHOULD YOUR PLAN GO? (22 Dec 2026)
 *
 * A friend's plan leaned entirely on the one thing she had done for money
 * before. Her words: "would this make more sense for you or this, then you
 * choose, then it gives you the steps from there." Daniel: "give options and an
 * option for all", then "give a place to put what they want or option for
 * more than one thing".
 *
 * So the cards are TOGGLES: any one, any mix, or "All of them" as a shortcut,
 * plus a box for a direction of their own. One button builds the plan.
 *
 * ⚠️ Every line on a card is ours (WAYOUT_DIRECTIONS_PROMPT), scrubbed against
 * their figures and stored apart from their answers. What they type in the box
 * IS theirs, and is saved as an answer (`ownDirection`).
 * ⚠️ Choosing is free: the options are already stored. The plan that follows
 * is the one model call.
 */
export default function Directions({ dirs, own: ownStart = '', onBuild, onBack = null, busy = false, err = '' }) {
  const offered = dirs?.offered ?? []
  const [picked, setPicked] = useState(() => new Set(chosenKeys(dirs)))
  const [own, setOwn] = useState(ownStart ?? '')
  const allOn = offered.length > 0 && offered.every(d => picked.has(d.key))
  const ownText = own.trim()
  const count = picked.size + (ownText ? 1 : 0)

  function toggle(key) {
    setPicked(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }
  function toggleAll() {
    setPicked(allOn ? new Set() : new Set(offered.map(d => d.key)))
  }
  function build() {
    if (!count || busy) return
    onBuild(allOn ? ALL : [...picked], ownText)
  }

  return (
    <WayoutShell title="Choose a direction" wide>
      <div className="wayout__dirs">
        <h1 className="wayout__dirsh">Which way should your plan go?</h1>
        <p className="wayout__lead">
          From your answers, there’s more than one way out. Choose one, a few,
          or all of them. Or write your own. Your plan is built around what you
          choose.
        </p>
        <div className="wayout__dirgrid" role="group" aria-label="Directions">
          {offered.map(d => {
            const on = picked.has(d.key)
            return (
              <button key={d.key} type="button" aria-pressed={on}
                className={`wayout__dir${dirs.lean === d.key ? ' is-lean' : ''}${on ? ' is-on' : ''}`}
                onClick={() => toggle(d.key)} disabled={busy}>
                <span className="wayout__dirtick" aria-hidden="true">{on ? '✓' : ''}</span>
                {dirs.lean === d.key && <span className="wayout__dirtag">Where we’d start</span>}
                <b className="wayout__dirtitle">{d.title}</b>
                {d.from && <span className="wayout__dirfrom">From what you said: “{d.from}”</span>}
                {d.fits && <span className="wayout__dirtext">{d.fits}</span>}
                {d.asks && <span className="wayout__dirtext"><em>What it asks:</em> {d.asks}</span>}
                {dirs.lean === d.key && dirs.lean_why && <span className="wayout__dirwhy">{dirs.lean_why}</span>}
              </button>
            )
          })}
          <button type="button" aria-pressed={allOn} className={`wayout__dir is-all${allOn ? ' is-on' : ''}`}
            onClick={toggleAll} disabled={busy}>
            <span className="wayout__dirtick" aria-hidden="true">{allOn ? '✓' : ''}</span>
            <b className="wayout__dirtitle">All of them</b>
            <span className="wayout__dirtext">
              Your plan tries each one, starting with the quickest to test, and
              tells you when to lean one way.
            </span>
          </button>
        </div>

        <label className="wayout__dirown">
          <b>Something else in mind?</b>
          <span>Write the direction you want. Your plan will be built around it too.</span>
          <textarea value={own} onChange={e => setOwn(e.target.value)} maxLength={400} disabled={busy}
            placeholder="I’d like to turn my baking into a small weekend business." />
        </label>

        {err && <p className="wayout__path-err" role="alert">{err}</p>}
        <div className="wayout__dirbar">
          <button type="button" className="wayout__btn" onClick={build} disabled={!count || busy}>
            {busy ? 'Building your plan…'
              : !count ? 'Choose at least one'
              : count === 1 ? 'Build my plan around this'
              : `Build my plan around these ${count}`}
          </button>
          <p className="wayout__dirfoot">You can choose differently later, from your plan.</p>
          {onBack && (
            <button type="button" className="wayout__linkbtn" onClick={onBack} disabled={busy}>Keep my plan as it is</button>
          )}
        </div>
      </div>
    </WayoutShell>
  )
}
