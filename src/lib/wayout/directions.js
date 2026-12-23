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

/**
 * ⭐ 22 Dec 2026, Daniel: "give a place to put what they want or option for
 * more than one thing". `chosen` is now ALL or an ARRAY of keys (older rows
 * hold a single key string, still read). What they type themselves lives in
 * `answers.ownDirection`, because it IS their words: quotable, and its figures
 * count as theirs. Only our options stay out of answers.
 */
export function chosenKeys(dirs) {
  const c = dirs?.chosen
  if (!c) return []
  if (c === ALL) return (dirs.offered ?? []).map(d => d.key)
  return (Array.isArray(c) ? c : [c]).filter(k => (dirs.offered ?? []).some(d => d.key === k))
}

/** The directions they chose (all of them for "all"), or []. */
export function chosenDirections(dirs) {
  const keys = chosenKeys(dirs)
  return (dirs?.offered ?? []).filter(d => keys.includes(d.key))
}

const ownText = answers => String(answers?.ownDirection ?? '').trim()

/** A short name for the choice, for the line above the plan. */
export function choiceLabel(dirs, answers = {}) {
  const picked = chosenDirections(dirs)
  const own = ownText(answers)
  const n = picked.length + (own ? 1 : 0)
  if (!dirs?.chosen && !own) return null
  if (dirs?.chosen === ALL && !own) return 'all of the directions'
  if (n > 1) return `${n} directions`
  if (own && !picked.length) return own.length > 60 ? `${own.slice(0, 60).replace(/\s+\S*$/, '')}…` : own
  return picked[0]?.title ?? null
}

/**
 * The block appended to the plan prompt's USER turn. Empty when nothing was
 * chosen, so a plan without a choice is written exactly as before.
 * ⚠️ Our options are labelled as ours; their own direction is quoted as theirs.
 */
export function directionBlock(dirs, answers = {}) {
  const picked = chosenDirections(dirs)
  const own = ownText(answers)
  if (!picked.length && !own) return ''
  const line = d => `  - ${d.title}${d.from ? ` (grows from: ${d.from})` : ''}`
  const chosenKeysList = picked.map(d => d.key)
  const others = (dirs?.offered ?? []).filter(d => !chosenKeysList.includes(d.key))
  const allOfThem = dirs?.chosen === ALL || (picked.length > 1 && !others.length)
  let out = '\n\nDIRECTION THEY CHOSE (the options were written by us; the words are ours, not theirs)\n'
  if (picked.length) {
    out += allOfThem ? 'They chose ALL of them:\n'
      : picked.length > 1 ? `They chose MORE THAN ONE (${picked.length}):\n` : 'They chose:\n'
    out += picked.map(line).join('\n')
  }
  if (own) {
    out += `${picked.length ? '\n' : ''}They also wrote a direction of their OWN, in their words ("ownDirection" in their answers):\n  - "${own}"`
  }
  if (others.length) out += `\nThe other directions they were shown:\n${others.map(line).join('\n')}`
  return out
}

/**
 * Choosing is a write of something already stored: no model call.
 * `keys` is ALL, one key, or an array; unknown keys are dropped. An empty
 * choice is allowed only when they wrote their own (`hasOwn`).
 */
export function choose(dirs, keys, hasOwn = false) {
  if (!dirs || !Array.isArray(dirs.offered)) return dirs
  let chosen
  if (keys === ALL) chosen = ALL
  else {
    const list = (Array.isArray(keys) ? keys : [keys]).filter(k => dirs.offered.some(d => d.key === k))
    if (!list.length && !hasOwn) return dirs
    chosen = list.length === dirs.offered.length ? ALL : list
  }
  return { ...dirs, chosen, chosenAt: new Date().toISOString() }
}
