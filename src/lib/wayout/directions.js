/**
 * ⭐⭐ DIRECTIONS: the choice before the plan (22 Dec 2026).
 *
 * A friend's plan was built entirely on the one thing she had done for money
 * before, and she said so: "would this make more sense for you or this, then
 * you choose." Daniel: "give options and an option for all."
 *
 * So before the first plan they see two or three directions written from their
 * answers (WAYOUT_DIRECTIONS_PROMPT), choose one or all of them, and the plan
 * is written inside that choice.
 *
 * 🔴 THE DIRECTIONS ARE OUR WORDS, NEVER THEIRS. They live in
 * `wayout_sessions.directions`, never in `answers`, and reach the plan prompt
 * only in the user turn, labelled as ours. Everything in `answers` counts as
 * something the person said to the invention guards, so our text there would
 * become "their" facts and "their" quotes.
 *
 * Pure functions, so the rules are tested rather than eyeballed.
 */
import { scrubFigures, forReaders } from './mapContract'

export const DIRECTION_KEYS = ['a', 'b', 'c']
export const ALL = 'all'

const clean = (t, answers, max) => {
  if (typeof t !== 'string') return ''
  let s = forReaders(scrubFigures(t.trim(), answers)).replace(/\s+/g, ' ').trim()
  if (max && s.length > max) s = `${s.slice(0, max).replace(/\s+\S*$/, '')}…`
  return s
}

/**
 * What the model sent, made safe to show. Returns { crisis: true }, a
 * directions object, or null when there is nothing worth offering (the caller
 * then writes the plan the way it always did: a failure here is never a wall).
 */
export function enforceDirections(raw, answers = {}) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.crisis === true) return { crisis: true }
  const list = Array.isArray(raw.directions) ? raw.directions : []
  const seen = new Set()
  const offered = []
  for (const d of list) {
    if (offered.length >= 3) break
    const title = clean(d?.title, answers, 70)
    // 🔴 A title is what they choose by. One with a figure in it was making a
    // promise (the prompt says no numbers at all), so it does not get offered.
    if (!title || /\d/.test(title)) continue
    const k = title.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    offered.push({
      key: DIRECTION_KEYS[offered.length],
      oldKey: d?.key,
      title,
      from: clean(d?.from, answers, 120),
      fits: clean(d?.fits, answers, 260),
      asks: clean(d?.asks, answers, 260),
    })
  }
  // One option is not a choice. Two is the least that is.
  if (offered.length < 2) return null
  const lean = offered.find(d => d.oldKey === raw.lean)?.key ?? null
  return {
    offered: offered.map(({ oldKey: _k, ...d }) => d),
    lean,
    lean_why: lean ? clean(raw.lean_why, answers, 260) : '',
    chosen: null,
    at: new Date().toISOString(),
  }
}

/** The direction they chose, or every one of them for "all", or []. */
export function chosenDirections(dirs) {
  if (!dirs?.chosen || !Array.isArray(dirs.offered)) return []
  if (dirs.chosen === ALL) return dirs.offered
  return dirs.offered.filter(d => d.key === dirs.chosen)
}

/** A short name for the choice, for the line above the plan. */
export function choiceLabel(dirs) {
  if (dirs?.chosen === ALL) return 'all of the directions'
  return chosenDirections(dirs)[0]?.title ?? null
}

/**
 * The block appended to the plan prompt's USER turn. Empty when nothing was
 * chosen, so a plan without a choice is written exactly as before.
 * ⚠️ Labelled as ours, on purpose: the map prompt is told never to quote it or
 * take anything in it as a fact they gave.
 */
export function directionBlock(dirs) {
  const picked = chosenDirections(dirs)
  if (!picked.length) return ''
  const line = d => `  - ${d.title}${d.from ? ` (grows from: ${d.from})` : ''}`
  const others = dirs.chosen === ALL ? [] : dirs.offered.filter(d => d.key !== dirs.chosen)
  return '\n\nDIRECTION THEY CHOSE (we wrote these options; the words are ours, not theirs)\n'
    + (dirs.chosen === ALL ? 'They chose ALL of them:\n' : 'They chose:\n')
    + picked.map(line).join('\n')
    + (others.length ? `\nThe other directions they were shown:\n${others.map(line).join('\n')}` : '')
}

/** Choosing is a write of something already stored: no model call. */
export function choose(dirs, key) {
  if (!dirs || !Array.isArray(dirs.offered)) return dirs
  if (key !== ALL && !dirs.offered.some(d => d.key === key)) return dirs
  return { ...dirs, chosen: key, chosenAt: new Date().toISOString() }
}
