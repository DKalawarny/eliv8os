import WayoutShell from './WayoutShell'
import { ALL } from '../../lib/wayout/directions'

/**
 * ⭐⭐ WHICH WAY SHOULD YOUR PLAN GO? (22 Dec 2026)
 *
 * A friend's plan leaned entirely on the one thing she had done for money
 * before. Her words: "would this make more sense for you or this, then you
 * choose, then it gives you the steps from there." Daniel: "give options and an
 * option for all."
 *
 * ⚠️ Every line on a card is ours (WAYOUT_DIRECTIONS_PROMPT), scrubbed against
 * their figures and stored apart from their answers. "From what you said" is
 * the one place a card points at them, and it is their own few words.
 * ⚠️ Choosing is free and instant: the options are already stored, so picking
 * is a write, not a model call. The plan that follows is the one call.
 */
export default function Directions({ dirs, onPick, onBack = null, busy = false, err = '' }) {
  const offered = dirs?.offered ?? []
  return (
    <WayoutShell title="Choose a direction" wide>
      <div className="wayout__dirs">
        <h1 className="wayout__dirsh">Which way should your plan go?</h1>
        <p className="wayout__lead">
          From your answers, there’s more than one way out. Choose the one that
          feels right, or all of them, and your plan is built around it.
        </p>
        <div className="wayout__dirgrid">
          {offered.map(d => (
            <button key={d.key} type="button" className={`wayout__dir${dirs.lean === d.key ? ' is-lean' : ''}`}
              onClick={() => onPick(d.key)} disabled={busy}>
              {dirs.lean === d.key && <span className="wayout__dirtag">Where we’d start</span>}
              <b className="wayout__dirtitle">{d.title}</b>
              {d.from && <span className="wayout__dirfrom">From what you said: “{d.from}”</span>}
              {d.fits && <span className="wayout__dirtext">{d.fits}</span>}
              {d.asks && <span className="wayout__dirtext"><em>What it asks:</em> {d.asks}</span>}
              {dirs.lean === d.key && dirs.lean_why && <span className="wayout__dirwhy">{dirs.lean_why}</span>}
              <span className="wayout__dirgo">Build my plan around this →</span>
            </button>
          ))}
          <button type="button" className="wayout__dir is-all" onClick={() => onPick(ALL)} disabled={busy}>
            <b className="wayout__dirtitle">All of them</b>
            <span className="wayout__dirtext">
              Your plan tries each one, starting with the quickest to test, and
              tells you when to lean one way.
            </span>
            <span className="wayout__dirgo">Build my plan around all of them →</span>
          </button>
        </div>
        {err && <p className="wayout__path-err" role="alert">{err}</p>}
        <p className="wayout__dirfoot">You can choose a different direction later, from your plan.</p>
        {onBack && (
          <button type="button" className="wayout__linkbtn" onClick={onBack} disabled={busy}>Keep my plan as it is</button>
        )}
      </div>
    </WayoutShell>
  )
}
