/**
 * OpenAI embeddings — vector embedding for RAG chunks.
 *
 * We use OpenAI's text-embedding-3-small because:
 *
 *   1. It's the model every embedding column in our migrations is sized for
 *      (vector(1536) — see migrations 001, 012, 013, 022). Switching models
 *      means a column-retype migration and a re-embedding pass, neither of
 *      which is currently worth doing for marginal recall gains.
 *
 *   2. Cost: $0.02 per million tokens. Indexing a 300-page book is well
 *      under a cent. Cheaper than Voyage AI's voyage-3 ($0.06/MT) and
 *      basically negligible at our scale.
 *
 *   3. Recall on business prose (SOPs, financial docs, conversational text)
 *      is good enough — the difference between text-embedding-3-small and
 *      a state-of-the-art retrieval model rarely shows up in real Q&A
 *      against a single tenant's document library.
 *
 *   Model:      Supabase gte-small, run inside the `embed` Edge Function
 *   Dimensions: 384 (matches the pgvector columns after migration 029)
 *   Max input:  ~512 tokens per text; the chunker stays well under
 *   Batch size: 128 texts per call
 *
 * Setup:
 *   supabase functions deploy embed
 *   No API key. No vendor. Inference runs in the Edge Runtime itself.
 *
 * History worth keeping:
 *   This read import.meta.env.VITE_OPENAI_API_KEY and called api.openai.com
 *   from the browser. Vite inlines VITE_ vars, so that key would have shipped
 *   to every visitor — the same failure that retired VITE_ANTHROPIC_API_KEY.
 *   It was never set, which is why embed() returned null and the whole RAG
 *   layer sat dead from April until this was fixed. Never reintroduce a
 *   VITE_-prefixed credential.
 *
 * Graceful degradation:
 *   If the function isn't deployed the client gets a 404, embed() returns
 *   null, and callers skip storing vectors. Uploads and the library still
 *   work; only search is off. Same pattern as search.js and indexer.js.
 */

import { supabase } from '../supabase'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const EMBED_URL    = `${SUPABASE_URL}/functions/v1/embed`

export const EMBEDDING_DIMS = 384

// Conservative per-input cap. text-embedding-3-small accepts up to 8,191
// tokens (~32k chars); we slice well below that so a single oversized
// chunk can't fail the whole batch. The chunker tries to keep chunks ~375
// tokens, so this is just a safety belt.
const MAX_CHARS_PER_INPUT = 8_000

// ⚠️ Batch size is set by the embed function's CPU budget, not by any API.
// gte-small runs inside the Edge Runtime, and one call that runs too long is
// killed with 546 WORKER_RESOURCE_LIMIT. 23 Oct: the first Google Drive
// import (45 chunks of ~1,300 chars) went in one call, hit that, and the
// whole file was stored with no vectors. Measured then: 4 of the longest
// chunks take ~1.6-2.1s and pass; 8 can fail.
const BATCH_SIZE = 4

// ⚠️ 23 Dec 2026: the count alone was not enough. Four chunks of ~1,300-1,500
// chars (5,124 chars in one call) measured 546 on a Markdown status document,
// and that day 22 of 78 uploads ended up partly or wholly unsearchable. A batch
// is now also capped by total characters, so long chunks travel two at a time.
const BATCH_CHARS = 3_000

// How many times one call is retried after the function runs out of compute or
// the network drops, before that chunk is stored without a vector. A 546 is
// usually momentary (measured: the same call passed seconds later), so giving
// up on the first one is what turned a blip into a file Solomon cannot find.
const RETRIES  = 3
const RETRY_MS = [800, 2000, 4000]


/**
 * Post one batch to the Edge Function. Returns embeddings in input order, or
 * an array of nulls when embeddings are switched off server-side.
 */
async function callEmbedFunction(inputs) {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    console.warn('[RAG] no session — embeddings skipped')
    return inputs.map(() => null)
  }

  const res = await fetch(EMBED_URL, {
    method:  'POST',
    headers: {
      Authorization:  `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ texts: inputs }),
  })

  // 404 means the function isn't deployed yet. A configuration state, not an
  // error — retrieval is simply off until `supabase functions deploy embed`.
  if (res.status === 404) {
    console.warn('[RAG] embed function not deployed — retrieval disabled')
    return inputs.map(() => null)
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`embed function error ${res.status}: ${body.slice(0, 200)}`)
  }

  const { embeddings } = await res.json()
  return Array.isArray(embeddings) ? embeddings : inputs.map(() => null)
}

/**
 * Embed a single string. Returns a float[] of length 1536, or null when
 * embeddings are unavailable.
 *
 * @param   {string}         text
 * @returns {number[]|null}
 */
export async function embed(text) {
  const [vec] = await callEmbedFunction([text.slice(0, MAX_CHARS_PER_INPUT)])
  return vec ?? null
}


/**
 * Embed multiple strings in batched API calls.
 * Returns embeddings in the same order as the input.
 *
 * @param   {string[]}          texts
 * @returns {(number[]|null)[]}
 */
export async function embedBatch(texts) {
  if (!texts.length) return []

  const results = []
  for (const batch of planBatches(texts.map(t => t.slice(0, MAX_CHARS_PER_INPUT)))) {
    results.push(...await embedOrSplit(batch))
  }
  return results
}

/**
 * Group texts into calls of at most BATCH_SIZE items and BATCH_CHARS
 * characters (a single longer text still travels alone). Order is preserved.
 */
export function planBatches(texts) {
  const batches = []
  let cur = [], chars = 0
  for (const t of texts) {
    if (cur.length && (cur.length >= BATCH_SIZE || chars + t.length > BATCH_CHARS)) {
      batches.push(cur); cur = []; chars = 0
    }
    cur.push(t); chars += t.length
  }
  if (cur.length) batches.push(cur)
  return batches
}

// Out of compute, a server error, or the network dropping. Anything else (a 400
// or 401) will not improve by asking again.
function isRetryable(err) {
  if (err?.name === 'TypeError') return true             // fetch failed outright
  return /embed function error (546|5\d\d|429)/.test(err?.message ?? '')
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * One batch. A retryable failure halves the batch; a single chunk is retried
 * with a pause before it is stored without a vector. ⭐ It never throws for a
 * retryable failure: the old version threw on anything but a 546, and the
 * indexer's catch then stored the WHOLE FILE with no vectors.
 */
async function embedOrSplit(batch, attempt = 0) {
  try {
    return await callEmbedFunction(batch)
  } catch (err) {
    if (!isRetryable(err)) throw err
    if (batch.length > 1) {
      const mid = Math.ceil(batch.length / 2)
      return [...await embedOrSplit(batch.slice(0, mid)), ...await embedOrSplit(batch.slice(mid))]
    }
    if (attempt < RETRIES) {
      await sleep(RETRY_MS[attempt] ?? 4000)
      return embedOrSplit(batch, attempt + 1)
    }
    console.warn('[RAG] embed failed on one chunk after retries; storing it without a vector:', err.message)
    return [null]
  }
}
