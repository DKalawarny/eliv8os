import { useState } from 'react'

/**
 * ⭐⭐ THE PLAN, FILLING IN WHILE THEY ANSWER.
 *
 * Daniel: "what about one of the boxes being built as you go through the test
 * so they are enticed to see the outcome?" A friend had just told him the
 * questions felt like a long survey with nothing to show for it until the end.
 *
 * So the same sheet sits under every tap and every question. Each row is
 * something THEY said, in their own labels and their own words, and the three
 * moves stay empty until the plan is built. The empty slots are the point: they
 * are the only part of the sheet the questions cannot fill.
 *
 * 🔴 NOTHING HERE IS WRITTEN BY US ABOUT THEM. No verdict, no score, no guess at
 * a move. A row is either their answer or it is absent.
 *
 * ⚠️ A row with nothing in it is not rendered, so the sheet only ever grows.
 * The money row is passed in by the caller only once the money screen is behind
 * them (Daniel: "the money should populate after so people don't get turned
 * off"), and it shows what comes in and what goes out, never a judgement on it.
 */
export default function PlanSoFar({ rows = [], empty = 'Your answers show here as you go.' }) {
  // Small screens only: folded to one line so the question keeps the screen.
  const [open, setOpen] = useState(false)
  const filled = rows.filter(r => (r.text && r.text.trim()) || (r.items && r.items.length))
  const last = filled[filled.length - 1]
  return (
    <aside className={`wayout__sheet${open ? ' is-open' : ''}`} aria-label="Your plan so far">
      <p className="wayout__sheeth">Your plan so far</p>
      <button type="button" className="wayout__sheetbar" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>Your plan so far</b>
        <span>{last ? (last.text || last.items.join(', ')) : empty}</span>
        <i aria-hidden="true" />
      </button>
      <div className="wayout__sheetbody">
        {filled.length === 0 && <p className="wayout__soempty">{empty}</p>}
        <ol className="wayout__trail">
          {filled.map(r => (
            <li className="wayout__trailrow" key={r.label}>
              <em>{r.label}</em>
              <p className={r.hand ? 'is-hand' : undefined}>{r.text || r.items.join(', ')}</p>
            </li>
          ))}
        </ol>
        <div className="wayout__sheetmoves">
          <p className="wayout__sheetnext">Your three moves</p>
          <div className="wayout__stones" aria-hidden="true"><b>1</b><b>2</b><b>3</b></div>
          <p className="wayout__sheetfine">Built from your answers when you finish.</p>
        </div>
      </div>
    </aside>
  )
}
