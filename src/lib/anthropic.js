/**
 * Claude — the browser-side client.
 *
 * Previously this file imported `@anthropic-ai/sdk` with
 * `dangerouslyAllowBrowser: true` and called Anthropic directly with
 * `VITE_ANTHROPIC_API_KEY`. That key shipped in every customer's bundle —
 * one DevTools Network tab away from being lifted and run up to the
 * Anthropic monthly limit.
 *
 * Now every call routes through the `claude` Supabase Edge Function:
 *
 *   Browser → POST /functions/v1/claude → Anthropic
 *                 (with user JWT)         (with secret key, server-side only)
 *
 * The Edge Function holds the Anthropic key, verifies the caller's JWT,
 * enforces caps server-side, and writes usage_events authoritatively.
 *
 * Public surface kept identical so existing tool pages don't need
 * touching: `callClaude`, `streamClaude`, `runToolCall`, `streamToolCall`,
 * plus the `SONNET` / `HAIKU` model constants.
 *
 * Setup checklist:
 *   1. Drop VITE_ANTHROPIC_API_KEY from .env.local — no longer needed.
 *   2. In Supabase → Edge Functions → Secrets, set ANTHROPIC_API_KEY.
 *   3. Deploy: `supabase functions deploy claude`.
 */

import { supabase } from './supabase'
import { assertWithinToolCap, assertWithinSpendCap, trackClaudeUsage } from './usage'
import { getCachedResponse, setCachedResponse } from './responseCache'

// ── Model constants ───────────────────────────────────────────────────────────
//
// Use these in every callClaude / runToolCall / streamToolCall call instead of
// hardcoding strings. Switching the whole app to a new model is then one edit.
//
// Haiku:  ~20× cheaper than Sonnet. Use for templated, structured, or short
//         outputs — greetings, newsletters, scorecards, safety checklists.
//         Noticeably faster (sub-second for short prompts).
//
// Sonnet: Full reasoning power. Use for strategy, nuanced financial analysis,
//         complex JSON with many interdependent fields, multi-turn conversation.

export const SONNET = 'claude-sonnet-4-6'
export const HAIKU  = 'claude-haiku-4-5'

// ── Prompt caching helper ─────────────────────────────────────────────────────
//
// Anthropic charges 90% less for tokens served from the prompt cache (same
// system prompt within 5 minutes). We mark long system prompts with
// `cache_control: { type: 'ephemeral' }` and ship them as a structured
// block array; short prompts are passed as plain strings (Anthropic's
// minimum cacheable block is large enough that caching a greeting would
// be ignored anyway).
//
// The Edge Function accepts either shape on its `systemPrompt` /
// `systemBlocks` body fields, so the wire format mirrors what the SDK
// used to receive.

const MIN_CACHE_CHARS = 500

// Cache lifetime.
//
// Anthropic charges 1.25x base to write a 5-minute entry and 2x for a
// one-hour one; reads are 0.1x either way. So the question is simply how
// often a session crosses the window and has to pay the write again.
//
// Five minutes is too short for THIS product. Solomon's answers are long and
// meant to be thought about — the owner reads one, checks something in
// QuickBooks, gets interrupted by a job, and replies eight minutes later.
// Under a 5m entry most of those turns re-write at 1.25x. Over an eight-turn
// conversation with four such gaps that is roughly twice the cost of writing
// once at 2x and reading the rest at 0.1x.
//
// Tools keep the 5-minute default: they are one-shot generates, and the only
// follow-up (a refine) lands within seconds.
const TTL_CONVERSATION = '1h'
const TTL_TOOL         = '5m'

function buildSystemPayload(text, ttl) {
  if (!text || text.length < MIN_CACHE_CHARS) {
    return { systemPrompt: text || '' }
  }
  return {
    systemBlocks: [
      { type: 'text', text, cache_control: cacheControl(ttl) },
    ],
  }
}

function cacheControl(ttl) {
  return ttl ? { type: 'ephemeral', ttl } : { type: 'ephemeral' }
}

/**
 * Two-block system payload: a STABLE prefix that gets the cache marker, and a
 * VOLATILE suffix that does not.
 *
 * This exists because single-block caching was silently never hitting on the
 * Advisor. A cache entry is keyed on the exact text of everything up to and
 * including the marked block — so folding query-dependent material (semantic
 * search hits, the safety brief, recalled past conversations) into the same
 * block as the system prompt changes the text on every single turn and misses
 * the cache every single time. We were paying full freight for ~5k tokens of
 * instructions plus the whole business context on every message, while a
 * comment in this file claimed we were saving 90%.
 *
 * Order is load-bearing. Anthropic caches the prefix UP TO the marker, so
 * anything that varies per question must come after it.
 */
function buildSplitSystemPayload(stable, volatile, ttl) {
  if (!stable || stable.length < MIN_CACHE_CHARS) {
    return { systemPrompt: [stable, volatile].filter(Boolean).join('') }
  }
  const blocks = [{ type: 'text', text: stable, cache_control: cacheControl(ttl) }]
  if (volatile) blocks.push({ type: 'text', text: volatile })
  return { systemBlocks: blocks }
}

// ── Edge Function URL builder ─────────────────────────────────────────────────
//
// We can't use supabase.functions.invoke() for the streaming case (it
// awaits the full body), so we always go through a hand-rolled fetch
// for symmetry. The token is read from the live session, not a one-time
// snapshot, so a token refresh between calls keeps working.

const SUPABASE_URL      = import.meta.env.VITE_SUPABASE_URL ?? ''
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''

async function authHeaders() {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token ?? ''
  return {
    'Authorization': `Bearer ${token}`,
    'apikey':        SUPABASE_ANON_KEY,
    'content-type':  'application/json',
  }
}

function claudeFunctionUrl() {
  return `${SUPABASE_URL}/functions/v1/claude`
}

// ── Low-level call ────────────────────────────────────────────────────────────

/**
 * Low-level Claude call. Does NOT enforce caps or log usage client-side —
 * the Edge Function handles both server-side. Use `runToolCall()` below for
 * anything the owner pays for; that adds an optimistic browser-side cap
 * check before the round-trip (faster failure UX).
 *
 * @param {object}  opts
 * @param {string}  opts.systemPrompt
 * @param {Array}   opts.messages
 * @param {number}  [opts.maxTokens=1024]
 * @param {boolean} [opts.json=false]
 * @param {string}  [opts.model=SONNET]
 * ⚠️ There is no skipCaps option any more. It was sent in the request body and
 * the edge function used it to disable its own cap check — meaning any signed-in
 * user could spend without limit. Exemption from the per-tool count is now
 * decided server-side from toolId; nothing is exempt from the spend cap.
 */
export async function callClaude({
  promptKey,
  stableContext,
  systemPrompt,
  systemVolatile,
  messages,
  maxTokens = 1024,
  json      = false,
  model     = SONNET,
  // ⚠️ This was missing. The edge function has always read `toolId` from the
  // body and defaults it to 'untagged' — and 'untagged' is in TOOL_CAP_EXEMPT,
  // so every call made through here has been landing in one unlabelled bucket
  // in usage_events. It still obeyed the spend cap, so nothing was uncapped;
  // what was lost was the ability to answer "what does this feature cost".
  // Passing it changes nothing for existing callers (they send undefined and
  // get the same 'untagged' default they already had).
  toolId,
  kind,
  // ⭐ Low for anything that should be the same tomorrow as it was today. See
  // the note in the edge function: every call in this product ran at the API
  // default of 1.0 until somebody noticed their plan changing under them.
  temperature,
  // ⚠️ NO TIMEOUT MEANS NO FAILURE, ONLY A SPINNER. Daniel sat on "About twenty
  // seconds" indefinitely and there was nothing in the product that could ever
  // have ended it — a fetch with no signal waits as long as the browser will,
  // which on a stalled connection is minutes. A caller that wants to bound it
  // passes one; nothing existing changes.
  signal,
}) {
  // ⭐ promptKey path: the prompt text stays on the server. The caller sends a
  // key and its own context; the edge function resolves the key and assembles
  // the blocks. See supabase/functions/_shared/prompts.ts for why.
  const sys = promptKey
    ? { promptKey, stableContext, volatileContext: systemVolatile }
    : systemVolatile
      ? buildSplitSystemPayload(systemPrompt, systemVolatile)
      : buildSystemPayload(systemPrompt)
  const headers = await authHeaders()

  const res = await fetch(claudeFunctionUrl(), {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      ...sys,
      messages,
      maxTokens,
      model,
      json,
      ...(temperature !== undefined ? { temperature } : {}),
      stream: false,
      ...(toolId ? { toolId } : {}),
      ...(kind   ? { kind }   : {}),
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw functionError(res.status, errText)
  }

  const data = await res.json()
  const raw  = data.text ?? ''
  return json ? unwrapJson(raw) : raw
}

/**
 * ⭐⭐ THE CAPS ARE WORKING CORRECTLY AND THEY LOOK LIKE A CRASH.
 *
 * 🔴 Daniel hit the daily spend cap and the page said:
 *   Claude function error 429: {"error":"Daily limit reached ($4.01 of $4.00
 *   in the last 24 hours)...","code":"daily_limit_exceeded"}
 *
 * The edge function's own message is good — it is plain English and it says the
 * limit resets. Everything wrong with that screen was added by US, wrapping it
 * in a status code and a JSON blob. A raw error object in front of a person who
 * just answered thirty questions about their marriage is the product breaking
 * character, and it reads as broken rather than full.
 *
 * ⚠️ The status code still has to survive for callers that branch on it, so it
 * goes on the error as a property rather than into the sentence.
 */
function functionError(status, body) {
  let message = ''
  let code = ''
  let retryAt = null
  try {
    const parsed = JSON.parse(body)
    message = parsed?.error ?? ''
    code = parsed?.code ?? ''
    retryAt = parsed?.retry_at ?? null
  } catch {
    message = String(body ?? '').slice(0, 200)
  }
  // Only fall back to the raw shape when there is genuinely nothing to say.
  const err = new Error(message || `The service returned ${status}.`)
  err.status = status
  err.code = code
  if (retryAt) err.retryAt = retryAt
  return err
}

/**
 * Streaming Claude call — yields text chunks in real time via onChunk.
 * Used for the Advisor chat so responses appear word-by-word.
 *
 * The Edge Function emits a normalized SSE stream:
 *   data: {"type":"chunk","text":"..."}
 *   ...
 *   data: {"type":"done","usage":{...}}
 *
 * We parse line-by-line and call onChunk for each `chunk` event.
 *
 * @param {object}   opts
 * @param {string}   opts.systemPrompt
 * @param {Array}    opts.messages
 * @param {number}   [opts.maxTokens=2000]
 * @param {string}   [opts.model=SONNET]
 * @param {Function} opts.onChunk
 * @returns {Promise<string>} full response text
 */
export async function streamClaude({
  promptKey,
  stableContext,
  systemPrompt,
  systemVolatile,
  messages,
  maxTokens = 2000,
  model     = SONNET,
  onChunk,
}) {
  // Advisor conversation. Usage IS recorded and the spend cap DOES apply — it
  // just does not burn one of the ten monthly runs a tool gets, because a
  // conversation is not a tool run. That exemption lives server-side in
  // TOOL_CAP_EXEMPT, keyed on toolId, where the browser cannot reach it.
  //
  // This path used to be treated as "low-level": no cap check and, worse, no
  // usage recorded at all — so the product's biggest cost driver was invisible
  // to its own spend cap.
  const { text } = await streamClaudeRaw({
    // Tagged so conversation spend is attributable in usage_events rather than
    // landing in 'untagged'. Both are exempt from the per-tool COUNT; only this
    // one tells you afterwards where the money went.
    toolId: 'advisor',
    kind:   'generate',
    promptKey,
    stableContext,
    systemPrompt,
    systemVolatile,
    // Streaming is the conversational path, so it gets the long entry.
    cacheTtl: TTL_CONVERSATION,
    messages,
    maxTokens,
    model,
    onChunk,
  })
  return text
}

/**
 * ⭐ Streaming Advisor turn WITH TOOLS — one leg of the loop.
 *
 * Same wire path as streamClaude, but the caller gets back everything it needs
 * to decide whether the turn is finished:
 *
 *   { text, toolUses: [{ id, name, input }], stopReason }
 *
 * `stopReason === 'tool_use'` means Solomon asked to run something and is
 * waiting on the result — run it, append the tool_result, and call this again.
 * The loop itself lives in the caller (see Advisor.jsx and lib/solomonTools.js)
 * so tools execute in the browser under the owner's own session and RLS.
 */
export async function streamClaudeTurn({
  promptKey,
  stableContext,
  systemPrompt,
  systemVolatile,
  messages,
  tools,
  toolChoice,
  maxTokens = 2000,
  model     = SONNET,
  onChunk,
}) {
  return streamClaudeRaw({
    toolId: 'advisor',
    kind:   'generate',
    promptKey,
    stableContext,
    systemPrompt,
    systemVolatile,
    cacheTtl: TTL_CONVERSATION,
    messages,
    tools,
    toolChoice,
    maxTokens,
    model,
    onChunk,
  })
}

// ── Gated billable call ───────────────────────────────────────────────────────

/**
 * Gated Claude call for tool generates + refines. Cap check happens twice:
 *
 *   1. Browser-side (this function) — for fast failure UX. If the cap is
 *      already known to be hit, we throw before the round-trip so the
 *      user sees the modal in <100ms instead of waiting on a request.
 *
 *   2. Edge Function — authoritative. The browser check could be stale or
 *      bypassed. The server is the source of truth.
 *
 * Usage tracking happens only server-side now (browser-side trackClaudeUsage
 * was bypassable by a malicious client and is no longer the source of
 * truth).
 *
 * @param {object}  opts
 * @param {string}  opts.companyId
 * @param {string}  [opts.userId]
 * @param {string}  opts.toolId
 * @param {'generate'|'refine'} [opts.kind='generate']
 * @param {string}  opts.systemPrompt
 * @param {Array}   opts.messages
 * @param {number}  [opts.maxTokens=1024]
 * @param {boolean} [opts.json=false]
 * @param {string}  [opts.model=SONNET]
 * @param {boolean} [opts.noCache=false]
 * @throws {CapExceededError | SpendCapExceededError}
 */
export async function runToolCall({
  promptKey,
  stableContext,
  companyId,
  userId     = null,
  toolId,
  kind       = 'generate',
  systemPrompt,
  messages,
  maxTokens  = 1024,
  json       = false,
  model      = SONNET,
  noCache    = false,
}) {
  // Browser-side optimistic cap check. Fail fast on a known-over cap;
  // the Edge Function repeats the check authoritatively.
  await Promise.all([
    assertWithinToolCap(companyId, toolId),
    assertWithinSpendCap(companyId),
  ])

  // Response cache check — same shape and behaviour as before. The cache
  // lives in localStorage (see responseCache.js) so this happens entirely
  // in the browser.
  if (!noCache && kind === 'generate') {
    const cached = await getCachedResponse({ companyId, toolId, kind, systemPrompt, messages })
    if (cached) return cached
  }

  // 🔴 This function ACCEPTED promptKey and stableContext and then dropped
  // them on the floor — it built the body from `systemPrompt`, which the tool
  // pages stopped sending when the prompts moved server-side. So the edge
  // function fell through to its legacy string path and every tool generate
  // ran with a system prompt of "" plus the respond-in-JSON suffix. The model
  // still returned parseable JSON, the page still rendered it, and nothing
  // anywhere said the prompt was missing.
  //
  // ⚠️ The shape to watch for, same as the milestone_id column: two sides each
  // internally coherent, disagreeing with each other, and no error in between.
  // The unused-parameter warning was the only signal and it was in the linter,
  // not the product. See anthropic.test.js.
  const sys = promptKey
    ? { promptKey, stableContext, cacheTtl: TTL_TOOL }
    : buildSystemPayload(systemPrompt, TTL_TOOL)
  const headers = await authHeaders()

  const res = await fetch(claudeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...sys,
      messages,
      maxTokens,
      model,
      json,
      stream:    false,
      toolId,
      kind,
    }),
  })

  if (!res.ok) {
    // 429 means a cap was hit server-side — surface a structured error
    // so the existing isCapExceeded() / isSpendCapExceeded() guards in
    // tool pages still light up the right modal.
    if (res.status === 429) {
      const body = await res.json().catch(() => ({}))
      const err  = new Error(body.error ?? 'Cap exceeded')
      err.code   = body.code ?? 'cap_exceeded'
      err.name   = body.code === 'spend_cap_exceeded' ? 'SpendCapExceededError' : 'CapExceededError'
      throw err
    }
    const errText = await res.text().catch(() => '')
    throw functionError(res.status, errText)
  }

  const data = await res.json()

  // ⭐ CUT OFF, or UNREADABLE? Say which.
  //
  // A tool that hits max_tokens returns JSON that stops mid-word, so the very
  // next thing to fail is JSON.parse — and the message the owner sees blames
  // the parser, or the model, for what is actually our token budget. That is
  // exactly how Library Intelligence burned a session on 22 Aug: output_tokens
  // sitting precisely on maxTokens while `safeParseJson` looked guilty and was
  // entirely correct.
  //
  // The edge function now forwards stop_reason, so the condition can be named
  // instead of diagnosed. Raise the caller's maxTokens when you see this.
  if (json && data.stop_reason === 'max_tokens') {
    const err = new Error(
      `The ${toolId ?? 'tool'} ran out of room at ${maxTokens} tokens and its answer was cut off mid-way, so nothing could be saved. Try again — if it keeps happening the budget for this tool needs raising.`,
    )
    err.code = 'max_tokens'
    throw err
  }

  const text = json ? unwrapJson(data.text ?? '') : (data.text ?? '')

  // Usage is now logged inside the Edge Function — no second client call.
  // We deliberately keep `trackClaudeUsage` exported so any non-Claude
  // callsite (Places, future providers) can still use it directly.
  void trackClaudeUsage // intentionally referenced to avoid dead-code import elimination

  if (!noCache && kind === 'generate') {
    setCachedResponse({ companyId, toolId, kind, systemPrompt, messages, response: text })
      .then(() => {})
  }

  return text
}

// ── Streaming gated call ──────────────────────────────────────────────────────

/**
 * Streaming gated call. Same cap check as runToolCall but yields text as it
 * arrives via onChunk(chunk, fullTextSoFar). Usage tracking is server-side.
 *
 * @param {object}   opts
 * @param {string}   opts.companyId
 * @param {string}   [opts.userId]
 * @param {string}   opts.toolId
 * @param {'generate'|'refine'} [opts.kind='generate']
 * @param {string}   opts.systemPrompt
 * @param {Array}    opts.messages
 * @param {number}   [opts.maxTokens=4000]
 * @param {boolean}  [opts.json=false]
 * @param {string}   [opts.model=SONNET]
 * @param {Function} [opts.onChunk]
 */
export async function streamToolCall({
  promptKey,
  stableContext,
  companyId,
  userId     = null,
  toolId,
  kind       = 'generate',
  systemPrompt,
  messages,
  maxTokens  = 4000,
  json       = false,
  model      = SONNET,
  onChunk,
}) {
  await Promise.all([
    assertWithinToolCap(companyId, toolId),
    assertWithinSpendCap(companyId),
  ])

  const { text } = await streamClaudeRaw({
    promptKey,
    stableContext,
    systemPrompt,
    messages,
    maxTokens,
    model,
    onChunk,
    toolId,
    kind,
    json,
  })

  return json ? unwrapJson(text) : text
}

// ── Internal: streaming fetch + SSE parser ────────────────────────────────────
//
// Shared by streamClaude (no caps) and streamToolCall (caps + tracking).
// The Edge Function does all the work; this just consumes its normalized
// SSE format.
//
// Wire format we expect, one event per `\n\n`-delimited block:
//   data: {"type":"chunk","text":"..."}
//   data: {"type":"tool_use","id":"toolu_…","name":"…","input":{…}}
//   data: {"type":"error","message":"..."}
//   data: {"type":"done","stop_reason":"tool_use","usage":{...}}
//
// Returns { text, toolUses, stopReason }. Callers that predate tool use take
// `.text` and ignore the rest.

async function streamClaudeRaw({
  promptKey,
  stableContext,
  systemPrompt,
  systemVolatile,
  cacheTtl,
  messages,
  tools,
  toolChoice,
  maxTokens,
  model,
  onChunk,
  toolId,
  kind,
  json    = false,
}) {
  const sys = promptKey
    ? { promptKey, stableContext, volatileContext: systemVolatile, cacheTtl }
    : systemVolatile
    ? buildSplitSystemPayload(systemPrompt, systemVolatile, cacheTtl)
    : buildSystemPayload(systemPrompt, cacheTtl)
  const headers = await authHeaders()

  const res = await fetch(claudeFunctionUrl(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...sys,
      messages,
      maxTokens,
      model,
      stream:   true,
      toolId,
      kind,
      json,
      ...(tools?.length ? { tools } : {}),
      ...(tools?.length && toolChoice ? { toolChoice } : {}),
    }),
  })

  if (!res.ok) {
    if (res.status === 429) {
      const body = await res.json().catch(() => ({}))
      const err  = new Error(body.error ?? 'Cap exceeded')
      err.code   = body.code ?? 'cap_exceeded'
      err.name   = body.code === 'spend_cap_exceeded' ? 'SpendCapExceededError' : 'CapExceededError'
      throw err
    }
    const errText = await res.text().catch(() => '')
    throw new Error(`Claude function error ${res.status}: ${errText.slice(0, 200)}`)
  }
  if (!res.body) {
    throw new Error('Claude function returned no stream body')
  }

  const reader  = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer     = ''
  let fullText   = ''
  let stopReason = null
  const toolUses = []

  // Iterate SSE events. We accumulate decoded bytes into `buffer`, split
  // on `\n\n`, and parse each event's `data:` line. `chunk` events drive
  // onChunk; `error` events throw; `done` carries the stop reason.
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    const events = buffer.split('\n\n')
    buffer = events.pop() ?? ''
    for (const ev of events) {
      for (const line of ev.split('\n')) {
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload) continue
        try {
          const data = JSON.parse(payload)
          if (data.type === 'chunk' && typeof data.text === 'string') {
            fullText += data.text
            onChunk?.(data.text, fullText)
          } else if (data.type === 'tool_use') {
            toolUses.push({ id: data.id, name: data.name, input: data.input ?? {} })
          } else if (data.type === 'done') {
            stopReason = data.stop_reason ?? null
          } else if (data.type === 'error') {
            throw new Error(data.message || 'Stream error')
          }
        } catch (e) {
          if (e instanceof SyntaxError) continue   // skip malformed line
          throw e
        }
      }
    }
  }

  return { text: fullText, toolUses, stopReason }
}

// ── JSON fence cleanup ────────────────────────────────────────────────────────
//
// Claude occasionally wraps JSON output in ``` fences even when told not
// to. We strip them defensively so JSON.parse() at callsites doesn't
// have to know about it. Mirrors the original implementation.

function unwrapJson(text) {
  if (typeof text !== 'string') return text
  let s = text.trim()

  const fenceMatch = s.match(/^```(?:json|javascript|js)?\s*([\s\S]*?)\s*```$/i)
  if (fenceMatch) return fenceMatch[1].trim()

  const firstBrace   = s.indexOf('{')
  const firstBracket = s.indexOf('[')
  const firstOpen    = [firstBrace, firstBracket]
    .filter(i => i !== -1)
    .sort((a, b) => a - b)[0]
  if (firstOpen === undefined) return s

  const lastBrace   = s.lastIndexOf('}')
  const lastBracket = s.lastIndexOf(']')
  const lastClose   = Math.max(lastBrace, lastBracket)
  if (lastClose <= firstOpen) return s

  return s.slice(firstOpen, lastClose + 1).trim()
}
