/**
 * Pure helpers for qbo-history (23 Dec 2026). No Deno, no network: imported by
 * the edge function and by src/lib/qboHistory.test.js.
 */
type Json = Record<string, unknown>

// ---- Multi-column P&L → one row per column -------------------------------

const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/[^\d.\-]/g, ''))
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : 0
}

// QuickBooks names its summary rows by `group`.
const TOTALS: Record<string, string> = {
  Income: 'income', COGS: 'cogs', GrossProfit: 'gross_profit', Expenses: 'expenses', NetIncome: 'net_income',
}

export function splitByColumn(report: Json) {
  const cols = (((report.Columns as Json | undefined)?.Column ?? []) as Json[])
  // Column 0 is the account name; the last is "Total" across the range.
  const periods = cols.map((c, i) => {
    const meta = ((c.MetaData ?? []) as Array<{ Name: string; Value: string }>)
    const start = meta.find(m => m.Name === 'StartDate')?.Value
    const end = meta.find(m => m.Name === 'EndDate')?.Value
    return { i, title: String(c.ColTitle ?? ''), start, end }
  }).filter(p => p.i > 0 && p.start && p.end && p.title.toLowerCase() !== 'total')

  const out = periods.map(p => ({
    period_start: p.start!, period_end: p.end!, label: periodLabel(p.start!, p.end!, p.title),
    income: 0, cogs: 0, gross_profit: 0, expenses: 0, net_income: 0,
    lines: [] as Array<{ section: string; label: string; amount: number }>,
  }))

  const walk = (node: Json | undefined, section: string) => {
    const rows = ((node?.Row ?? []) as Json[])
    for (const row of rows) {
      const group = String(row.group ?? '')
      const header = ((row.Header as Json | undefined)?.ColData as Json[] | undefined)?.[0]?.value
      const sec = group && TOTALS[group] ? group : (section || String(header ?? group))
      const colData = row.ColData as Json[] | undefined
      if (colData?.length && !row.Rows) {
        const label = String(colData[0]?.value ?? '')
        periods.forEach((p, k) => {
          const amt = num(colData[p.i]?.value)
          if (label && amt) out[k].lines.push({ section: sec, label, amount: amt })
        })
      }
      if (row.Rows) walk(row.Rows as Json, sec)
      const summary = (row.Summary as Json | undefined)?.ColData as Json[] | undefined
      const key = TOTALS[group]
      if (summary && key) periods.forEach((p, k) => { (out[k] as Record<string, unknown>)[key] = num(summary[p.i]?.value) })
    }
  }
  walk(report.Rows as Json, '')
  return out
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "2019", "2026 (to Dec 24)", "Sep 2026", "Dec 2026 (to Dec 24)". QuickBooks'
 * own titles ("Jan - Dec. 2019", "Dec. 1-24, 2026") read like a report header.
 */
export function periodLabel(start: string, end: string, fallback = ''): string {
  const [sy, sm, sd] = start.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  if (!sy || !ey) return fallback
  const lastDay = new Date(Date.UTC(ey, em, 0)).getUTCDate()
  const upTo = ` (to ${MON[em - 1]} ${ed})`
  if (sm === 1 && sd === 1 && sy === ey && (em > 1 || ed > 31)) {
    return `${sy}${em === 12 && ed === 31 ? '' : upTo}`
  }
  if (sy === ey && sm === em && sd === 1) {
    return `${MON[sm - 1]} ${sy}${ed === lastDay ? '' : upTo}`
  }
  return fallback || `${start} to ${end}`
}

/** Years before the books had anything in them are not history. */
export function trimEmptyLead<T extends { income: number; expenses: number; cogs: number; net_income: number }>(rows: T[]): T[] {
  const first = rows.findIndex(r => r.income || r.expenses || r.cogs || r.net_income)
  return first < 0 ? [] : rows.slice(first)
}

// ---- One invoice / sales receipt → one qbo_jobs row ------------------------

export function jobRow(t: Json, kind: string, companyId: string, syncedAt: string) {
  const lines = ((t.Line ?? []) as Json[])
    .filter(l => l.DetailType === 'SalesItemLineDetail' || l.DetailType === 'DescriptionOnly')
    .map(l => {
      const d = (l.SalesItemLineDetail ?? {}) as Json
      return {
        item: ((d.ItemRef as Json | undefined)?.name as string) ?? null,
        description: (l.Description as string) ?? null,
        qty: d.Qty ?? null,
        rate: d.UnitPrice ?? null,
        amount: l.Amount ?? null,
      }
    })
  return {
    company_id: companyId,
    kind,
    qbo_id: String(t.Id),
    txn_date: String(t.TxnDate),
    doc_number: (t.DocNumber as string) ?? null,
    customer: ((t.CustomerRef as Json | undefined)?.name as string) ?? null,
    total: num(t.TotalAmt),
    balance: kind === 'invoice' ? num(t.Balance) : 0,
    lines,
    synced_at: syncedAt,
  }
}
