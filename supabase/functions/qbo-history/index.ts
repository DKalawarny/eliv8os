/**
 * qbo-history — the company's whole QuickBooks history in one pull.
 *
 * ⭐ WHY (23 Dec 2026). The owner asked to see "history of jobs, pricing, P&L
 * over the company history". qbo-sync pulls one period into
 * financial_snapshots, and everything reads that table newest-PULLED first,
 * capped at four — so it can never hold a history. This writes two tables
 * built for it (migration 117):
 *
 *   financial_history  P&L totals + every line, one row per YEAR since the
 *                      company started and per MONTH for the last 36. Two
 *                      multi-column report calls, not one call per period.
 *   qbo_jobs           every invoice and sales receipt: date, customer, the
 *                      lines (what was sold, qty, rate) and the total. This is
 *                      the pricing history.
 *
 * Idempotent: rows are upserted on their natural keys, so pulling again
 * refreshes in place. Reading QuickBooks costs nothing; no model is called.
 */

import { corsHeaders, json, preflight } from '../_shared/cors.ts'
import { authedUser, serviceClient } from '../_shared/supabase.ts'
import { apiBase, refreshAccessToken, tid } from '../_shared/qbo.ts'
import { decryptSecret, encryptSecret } from '../_shared/tokenCrypto.ts'
import { jobRow, splitByColumn, trimEmptyLead } from '../_shared/qboHistory.ts'

type Admin = ReturnType<typeof serviceClient>
type Json = Record<string, unknown>

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight()
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  try {
    const user = await authedUser(req)
    if (!['owner', 'admin', 'cfo'].includes(user.role ?? '')) {
      return json({ error: 'Forbidden: owner/admin/cfo role required' }, 403)
    }
    const admin = serviceClient()
    const { realmId, accessToken, integrationId } = await qboAccess(admin, user.companyId)
    const get = (path: string, params: Record<string, string> = {}) => qboGet(realmId, accessToken, path, params)

    const today = new Date()
    const iso = (d: Date) => d.toISOString().slice(0, 10)

    // --- When did the books start? -----------------------------------------
    const ci = await get(`/v3/company/${realmId}/companyinfo/${realmId}`)
    const info = (ci.CompanyInfo ?? {}) as Json
    const started = String(info.CompanyStartDate ?? (info.MetaData as Json | undefined)?.CreateTime ?? '2015-01-01').slice(0, 10)
    const firstYear = Math.max(2000, Math.min(Number(started.slice(0, 4)) || 2015, today.getUTCFullYear()))
    // Some files carry history from before their start date (imports). Look
    // back further and let empty leading years fall away below.
    const lookFrom = `${Math.max(2000, firstYear - 5)}-01-01`

    // --- P&L by year, and by month for the last 36 -------------------------
    const yearly = await get(`/v3/company/${realmId}/reports/ProfitAndLoss`, {
      start_date: lookFrom, end_date: iso(today), summarize_column_by: 'Year', accounting_method: 'Accrual',
    })
    const m0 = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 35, 1))
    const monthly = await get(`/v3/company/${realmId}/reports/ProfitAndLoss`, {
      start_date: iso(m0), end_date: iso(today), summarize_column_by: 'Month', accounting_method: 'Accrual',
    })

    const syncedAt = new Date().toISOString()
    const yRows = trimEmptyLead(splitByColumn(yearly)).map(p => ({ ...p, granularity: 'year' }))
    const mRows = splitByColumn(monthly).map(p => ({ ...p, granularity: 'month' }))
    const historyRows = [...yRows, ...mRows].map(p => ({
      company_id: user.companyId, source: 'quickbooks', synced_at: syncedAt, ...p,
    }))
    if (historyRows.length) {
      const { error } = await admin.from('financial_history')
        .upsert(historyRows, { onConflict: 'company_id,source,granularity,period_start' })
      if (error) throw new Error(`history save: ${error.message}`)
    }

    // --- Every invoice and sales receipt -----------------------------------
    const jobs: Json[] = []
    for (const [entity, kind] of [['Invoice', 'invoice'], ['SalesReceipt', 'sales_receipt']] as const) {
      for (let start = 1; start < 100000; start += 1000) {
        const q = `select * from ${entity} startposition ${start} maxresults 1000`
        const res = await get(`/v3/company/${realmId}/query`, { query: q })
        const list = ((res.QueryResponse as Json | undefined)?.[entity] ?? []) as Json[]
        for (const t of list) jobs.push(jobRow(t, kind, user.companyId, syncedAt))
        if (list.length < 1000) break
      }
    }
    for (let i = 0; i < jobs.length; i += 500) {
      const { error } = await admin.from('qbo_jobs')
        .upsert(jobs.slice(i, i + 500), { onConflict: 'company_id,kind,qbo_id' })
      if (error) throw new Error(`jobs save: ${error.message}`)
    }

    await admin.from('integrations').update({ last_synced_at: syncedAt, last_sync_error: null }).eq('id', integrationId)

    return json({
      success: true,
      synced_at: syncedAt,
      years: yRows.length,
      months: mRows.length,
      jobs: jobs.length,
      first_year: yRows[0]?.label ?? null,
    })
  } catch (err) {
    console.error('[qbo-history]', err)
    const message = err instanceof Error ? err.message : String(err)
    return new Response(JSON.stringify({ error: message }), {
      status: message.startsWith('auth:') ? 401 : 500,
      headers: { ...corsHeaders, 'content-type': 'application/json' },
    })
  }
})

// ---------------------------------------------------------------------------

async function qboAccess(admin: Admin, companyId: string) {
  const { data: integration, error } = await admin.from('integrations')
    .select('id, realm_id, status').eq('company_id', companyId).eq('provider', 'quickbooks').maybeSingle()
  if (error) throw new Error(`integration lookup: ${error.message}`)
  if (!integration) throw new Error('QuickBooks not connected. Connect in Settings first.')
  if (integration.status !== 'connected') throw new Error(`QuickBooks status is ${integration.status}. Reconnect.`)

  const { data: secret } = await admin.from('integration_secrets')
    .select('access_token, refresh_token, expires_at').eq('integration_id', integration.id).maybeSingle()
  if (!secret) throw new Error('Missing tokens for integration — reconnect QuickBooks')

  let accessToken = await decryptSecret(secret.access_token)
  const realmId = await decryptSecret(integration.realm_id!)
  if (Date.now() >= new Date(secret.expires_at).getTime() - 60_000) {
    try {
      const r = await refreshAccessToken(await decryptSecret(secret.refresh_token))
      accessToken = r.access_token
      await admin.from('integration_secrets').update({
        access_token:  await encryptSecret(r.access_token),
        refresh_token: await encryptSecret(r.refresh_token),
        expires_at:    new Date(Date.now() + r.expires_in * 1000).toISOString(),
        updated_at:    new Date().toISOString(),
      }).eq('integration_id', integration.id)
    } catch (e) {
      await admin.from('integrations').update({ status: 'expired', last_sync_error: 'refresh_token_invalid' }).eq('id', integration.id)
      throw new Error(`Token refresh failed — reconnect QuickBooks. (${(e as Error).message})`)
    }
  }
  return { realmId, accessToken, integrationId: integration.id as string }
}

async function qboGet(_realmId: string, token: string, path: string, params: Record<string, string>): Promise<Json> {
  const url = new URL(`${apiBase()}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set('minorversion', '70')
  const res = await fetch(url.toString(), { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`qbo ${path.split('/').pop()} failed: ${res.status}${tid(res)} ${(await res.text()).slice(0, 300)}`)
  return await res.json() as Json
}
