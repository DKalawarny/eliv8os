import { supabase } from './supabase'

/**
 * Company history from QuickBooks (23 Dec 2026, migration 117).
 *
 * pullHistory()   asks qbo-history to read every year, the last 36 months and
 *                 every invoice / sales receipt. Free: QuickBooks only.
 * loadHistory()   reads what has been pulled, for the page and for Solomon.
 * summariseJobs() the pricing numbers: per year and per customer.
 */

export async function pullHistory() {
  const { data, error } = await supabase.functions.invoke('qbo-history', { method: 'POST', body: {} })
  if (error) {
    // functions.invoke hides the server's message behind a generic one.
    let msg = error.message
    try { msg = (await error.context?.json())?.error || msg } catch { /* keep generic */ }
    throw new Error(msg || 'Could not pull history')
  }
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * 🔴 The database hands back at most 1,000 rows per request, whatever
 * .limit() says. The first live pull had more than that and the page showed the
 * newest 1,000: 2019, 2020 and half of 2021 were silently missing. Page it.
 */
async function allJobs(companyId) {
  const out = []
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await supabase.from('qbo_jobs')
      .select('id, kind, txn_date, doc_number, customer, total, balance, lines')
      .eq('company_id', companyId)
      .order('txn_date', { ascending: false }).order('id')
      .range(from, from + 999)
    if (error) return { data: null, error }
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return { data: out, error: null }
}

export async function loadHistory(companyId) {
  if (!companyId) return { years: [], months: [], jobs: [] }
  const [h, j] = await Promise.all([
    supabase.from('financial_history')
      .select('granularity, period_start, period_end, label, income, cogs, gross_profit, expenses, net_income, lines, synced_at')
      .eq('company_id', companyId).order('period_start'),
    allJobs(companyId),
  ])
  if (h.error) throw new Error(h.error.message)
  if (j.error) throw new Error(j.error.message)
  const rows = h.data ?? []
  return {
    years:  rows.filter(r => r.granularity === 'year'),
    months: rows.filter(r => r.granularity === 'month'),
    jobs:   (j.data ?? []).filter(x => Number(x.total) !== 0 && !isPassThrough(x)),   // voided = 0
    leftOut: (j.data ?? []).filter(x => Number(x.total) !== 0 && isPassThrough(x)).length,
    syncedAt: rows.reduce((a, r) => (r.synced_at > a ? r.synced_at : a), ''),
  }
}

/**
 * ⭐ 23 Dec 2026, the owner's call: an invoice that only bills back a rental or
 * a reimbursement is not a job and must not move the pricing numbers (the first
 * real company billed a vehicle cost back monthly as "Rental Income").
 * Left out only when EVERY line is one, so a real job with a rental line stays.
 */
const PASS_THROUGH = /rental income|reimburs/i
export function isPassThrough(job) {
  const lines = job.lines ?? []
  return lines.length > 0 && lines.every(l => PASS_THROUGH.test(`${l.item ?? ''} ${l.description ?? ''}`))
}

/** What the job was, in a few words: the first line's description or item. */
export function jobWhat(job) {
  const l = (job.lines ?? []).find(x => x.description || x.item)
  return (l?.description || l?.item || '').replace(/\s+/g, ' ').trim()
}

const median = xs => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function summariseJobs(jobs) {
  const byYear = new Map(), byCustomer = new Map()
  for (const j of jobs) {
    const t = Number(j.total) || 0, y = String(j.txn_date).slice(0, 4), c = j.customer || 'No customer'
    if (!byYear.has(y)) byYear.set(y, [])
    byYear.get(y).push(t)
    if (!byCustomer.has(c)) byCustomer.set(c, { customer: c, totals: [], first: j.txn_date, last: j.txn_date })
    const e = byCustomer.get(c)
    e.totals.push(t)
    if (j.txn_date < e.first) e.first = j.txn_date
    if (j.txn_date > e.last) e.last = j.txn_date
  }
  const stat = ts => ({ count: ts.length, total: ts.reduce((a, b) => a + b, 0), average: ts.length ? ts.reduce((a, b) => a + b, 0) / ts.length : 0, median: median(ts), smallest: ts.length ? Math.min(...ts) : 0, largest: ts.length ? Math.max(...ts) : 0 })
  return {
    years: [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([year, ts]) => ({ year, ...stat(ts) })),
    customers: [...byCustomer.values()].map(e => ({ customer: e.customer, first: e.first, last: e.last, ...stat(e.totals) }))
      .sort((a, b) => b.total - a.total),
  }
}

export const money = (n, cents = false) =>
  (Number(n) || 0).toLocaleString('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 })

/**
 * What Solomon gets from the history: small, structured, every number from
 * QuickBooks. Years, the last twelve months, pricing by year, the biggest
 * customers, and the jobs that match what the owner just asked about.
 * Null when nothing has been pulled, so a company without it sees no change.
 */
const STOP = new Set(['about', 'their', 'there', 'which', 'would', 'should', 'could', 'price', 'priced', 'pricing', 'charge', 'charged', 'what', 'much', 'jobs', 'clean', 'cleaning', 'year', 'years', 'month', 'every', 'company', 'history'])
const r0 = n => Math.round(Number(n) || 0)

export function historyForSolomon(data, query = '') {
  if (!data || (!data.years.length && !data.jobs.length)) return null
  const { years, months, jobs, syncedAt } = data
  const s = summariseJobs(jobs)
  const q = String(query || '').toLowerCase()
  const words = q.split(/[^a-z0-9]+/).filter(w => w.length >= 5 && !STOP.has(w))
  const matches = q ? jobs.filter(j => {
    const c = (j.customer || '').toLowerCase()
    const text = `${c} ${jobWhat(j).toLowerCase()} ${(j.lines ?? []).map(l => (l.item || '').toLowerCase()).join(' ')}`
    return (c.length >= 3 && q.includes(c)) || words.some(w => text.includes(w))
  }).slice(0, 25) : []
  const lastYear = years[years.length - 1]
  return {
    source: 'QuickBooks',
    pulled_on: syncedAt ? syncedAt.slice(0, 10) : null,
    note: `Read straight from QuickBooks. "job_costs" is cost of goods sold; profit is QuickBooks net income: every expense including wages, payroll and casual labour is already taken off, and other income (for example a rental or reimbursement, listed in the lines) is added. It does not take off owner draws or dividends, or corporate income tax unless the books record it. A label ending "(to <date>)" is a partial period. Job prices are invoice and sales receipt totals, tax included where QuickBooks included it.`,
    years: years.map(y => ({ year: y.label, income: r0(y.income), job_costs: r0(y.cogs), expenses: r0(y.expenses), other_income_less_other_expenses: r0(y.net_income - (y.income - y.cogs - y.expenses)), profit: r0(y.net_income) })),
    last_12_months: months.slice(-12).map(m => ({ month: m.label, income: r0(m.income), profit: r0(m.net_income) })),
    jobs_by_year: s.years.map(y => ({ year: y.year, jobs: y.count, average: r0(y.average), middle_job: r0(y.median), total: r0(y.total) })),
    biggest_customers: s.customers.slice(0, 15).map(c => ({ customer: c.customer, jobs: c.count, average: r0(c.average), total: r0(c.total), first: c.first, last: c.last })),
    jobs_matching_question: matches.map(j => ({ date: j.txn_date, customer: j.customer, work: jobWhat(j).slice(0, 140), price: Number(j.total) })),
  }
}
