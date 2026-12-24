import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { fetchIntegration, formatRelative } from '../../lib/quickbooks'
import { pullHistory, loadHistory, summariseJobs, jobWhat, money } from '../../lib/companyHistory'

/**
 * Company history — /tools/history (23 Dec 2026).
 *
 * The owner asked to see "history of jobs, pricing, P&L over the company
 * history". Everything here is read from QuickBooks by qbo-history and stored
 * in financial_history + qbo_jobs (migration 117). No model is called on this
 * page; it is the books, laid out.
 */

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '')
// QuickBooks' net income includes other income and other expenses. Shown as
// its own column so a row visibly adds up.
const otherNet = r => Math.round(((Number(r.net_income) || 0) - ((Number(r.income) || 0) - (Number(r.cogs) || 0) - (Number(r.expenses) || 0))) * 100) / 100

export default function History() {
  const { profile } = useAuth()
  const companyId = profile?.company_id
  const [data, setData] = useState(null)
  const [integration, setIntegration] = useState(undefined)
  const [pulling, setPulling] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [view, setView] = useState('years')
  const [open, setOpen] = useState(null)
  const [q, setQ] = useState('')
  const [year, setYear] = useState('all')
  const [shown, setShown] = useState(100)
  const [allCustomers, setAllCustomers] = useState(false)

  const refresh = async () => setData(await loadHistory(companyId))
  useEffect(() => {
    if (!companyId) return
    refresh().catch(e => setError(e.message))
    fetchIntegration(companyId).then(setIntegration).catch(() => setIntegration(null))
  }, [companyId]) // eslint-disable-line react-hooks/exhaustive-deps

  const pull = async () => {
    setPulling(true); setError(''); setNote('')
    try {
      const r = await pullHistory()
      setNote(`Pulled ${r.years} year${r.years === 1 ? '' : 's'}${r.first_year ? ` (from ${r.first_year})` : ''}, ${r.months} months and ${r.jobs.toLocaleString()} invoices and receipts.`)
      await refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setPulling(false)
    }
  }

  const connected = integration?.status === 'connected'
  const rows = view === 'years' ? (data?.years ?? []) : (data?.months ?? [])
  const maxIncome = Math.max(1, ...rows.map(r => Number(r.income) || 0))
  const jobs = data?.jobs ?? []
  const summary = useMemo(() => summariseJobs(jobs), [jobs])
  const jobYears = summary.years.map(y => y.year).reverse()
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return jobs.filter(j =>
      (year === 'all' || String(j.txn_date).startsWith(year)) &&
      (!needle || `${j.customer ?? ''} ${jobWhat(j)} ${j.doc_number ?? ''} ${(j.lines ?? []).map(l => `${l.item ?? ''} ${l.description ?? ''}`).join(' ')}`.toLowerCase().includes(needle)))
  }, [jobs, q, year])
  const filteredTotal = filtered.reduce((a, j) => a + (Number(j.total) || 0), 0)
  const hasAny = (data?.years?.length ?? 0) + jobs.length > 0

  return (
    <div className="min-h-screen bg-ink-50">
      <div className="bg-white border-b border-ink-100">
        <div className="max-w-5xl mx-auto px-8 py-5 flex items-center justify-between gap-6 flex-wrap">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.2em] mb-0.5 text-brand-700">
              <Link to="/tools/cfo" className="hover:underline">Finances</Link> · Company history
            </div>
            <h1 className="text-xl font-bold text-ink-900 leading-tight">Every year, every job</h1>
            {data?.syncedAt && <p className="text-xs text-ink-500 mt-1">From QuickBooks, pulled {formatRelative(data.syncedAt)}</p>}
          </div>
          {connected && (
            <button type="button" onClick={pull} disabled={pulling}
              className="px-4 py-2 rounded-lg text-sm font-bold bg-brand-600 hover:bg-brand-700 text-white transition-colors disabled:opacity-60">
              {pulling ? 'Pulling from QuickBooks…' : hasAny ? 'Pull again' : 'Pull my history'}
            </button>
          )}
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-8 py-6 space-y-6">
        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
        {note && <div className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800">{note}</div>}

        {integration !== undefined && !connected && !hasAny && (
          <div className="bg-white border border-ink-100 rounded-xl p-6 text-sm text-ink-700">
            Connect QuickBooks in <Link to="/settings/integrations" className="text-brand-700 font-semibold hover:underline">Settings</Link> and
            this page fills with every year of your books and every invoice you have sent.
          </div>
        )}
        {connected && data && !hasAny && !pulling && (
          <div className="bg-white border border-ink-100 rounded-xl p-6 text-sm text-ink-700">
            Nothing pulled yet. <strong>Pull my history</strong> reads every year of your profit and loss and every invoice
            and sales receipt from QuickBooks. It takes under a minute.
          </div>
        )}

        {rows.length > 0 && (
          <section className="bg-white border border-ink-100 rounded-xl shadow-sm overflow-hidden min-w-0">
            <div className="flex items-center justify-between px-5 pt-4 pb-2 gap-4 flex-wrap">
              <h2 className="text-sm font-bold text-ink-900">Profit and loss</h2>
              <div className="flex rounded-lg border border-ink-200 overflow-hidden text-xs font-semibold">
                {['years', 'months'].map(v => (
                  <button key={v} type="button" onClick={() => { setView(v); setOpen(null) }}
                    className={`px-3 py-1.5 ${view === v ? 'bg-ink-900 text-white' : 'bg-white text-ink-600 hover:bg-ink-50'}`}>
                    {v === 'years' ? 'By year' : 'Last 36 months'}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-ink-500 border-b border-ink-100">
                    <th className="px-5 py-2 font-semibold">{view === 'years' ? 'Year' : 'Month'}</th>
                    <th className="px-3 py-2 font-semibold text-right">Income</th>
                    <th className="px-3 py-2 font-semibold text-right">Job costs</th>
                    <th className="px-3 py-2 font-semibold text-right">Expenses</th>
                    <th className="px-3 py-2 font-semibold text-right" title="Other income and other expenses, below the line in QuickBooks">Other income</th>
                    <th className="px-3 py-2 font-semibold text-right">Profit</th>
                    <th className="px-5 py-2 font-semibold text-right">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows].reverse().map(r => {
                    const key = `${r.granularity}-${r.period_start}`
                    const isOpen = open === key
                    return [
                      <tr key={key} onClick={() => setOpen(isOpen ? null : key)}
                        className="border-b border-ink-50 hover:bg-ink-50 cursor-pointer">
                        <td className="px-5 py-2.5 font-semibold text-ink-900">
                          {r.label}
                          <div className="h-1 mt-1 rounded bg-brand-100" style={{ width: `${Math.max(2, (Number(r.income) / maxIncome) * 100)}%` }} />
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(r.income)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-ink-600">{money(r.cogs)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-ink-600">{money(r.expenses)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-ink-500">{money(otherNet(r))}</td>
                        <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${Number(r.net_income) < 0 ? 'text-red-700' : 'text-ink-900'}`}>{money(r.net_income)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink-600">{pct(Number(r.net_income), Number(r.income))}</td>
                      </tr>,
                      isOpen && (
                        <tr key={`${key}-lines`} className="bg-ink-50">
                          <td colSpan={7} className="px-5 py-3">
                            <div className="grid sm:grid-cols-2 gap-x-8 gap-y-1 text-xs">
                              {(r.lines ?? []).map((l, i) => (
                                <div key={i} className="flex justify-between gap-3 border-b border-ink-100 py-0.5">
                                  <span className="text-ink-700 truncate">{l.label}</span>
                                  <span className="tabular-nums text-ink-900">{money(l.amount, true)}</span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ),
                    ]
                  })}
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-ink-500 border-t border-ink-100">Tap a {view === 'years' ? 'year' : 'month'} to see every account line behind it.
              <span className="block mt-1.5"><strong className="text-ink-700">Profit</strong> is QuickBooks' net income: income, minus job costs, minus every expense (wages, payroll and casual labour included), plus other income. Each row adds up to it.</span>
              <span className="block mt-1"><strong className="text-ink-700">Job costs</strong> are what QuickBooks files as cost of goods sold. <strong className="text-ink-700">Other income</strong> is money in that is not from jobs, such as a rental or reimbursement, less any other expenses.</span>
              <span className="block mt-1">What is not taken off: pay you take as draws or dividends rather than through payroll, and corporate income tax unless your bookkeeper records it during the year.</span></p>
          </section>
        )}

        {jobs.length > 0 && (
          <section className="space-y-6">
            {/* ⭐ 23 Dec: the owner read the first version ("Jobs, Average,
                Middle job") and could not tell what the numbers were. Every
                column now says what it counts, in words, under the table. */}
            <div className="bg-white border border-ink-100 rounded-xl shadow-sm overflow-hidden min-w-0">
              <div className="px-5 pt-4 pb-2">
                <h2 className="text-sm font-bold text-ink-900">What your jobs paid, year by year</h2>
                <p className="text-xs text-ink-500 mt-1">
                  Every invoice and sales receipt in QuickBooks counts as one job, so a monthly invoice to a regular client counts once a month.
                  Prices include tax where the invoice charged it. Tap a year to see its jobs below.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-ink-500 border-b border-ink-100">
                      <th className="px-5 py-2 font-semibold">Year</th>
                      <th className="px-3 py-2 font-semibold text-right">Jobs billed</th>
                      <th className="px-3 py-2 font-semibold text-right">Total billed</th>
                      <th className="px-3 py-2 font-semibold text-right">Typical job</th>
                      <th className="px-3 py-2 font-semibold text-right">Average job</th>
                      <th className="px-5 py-2 font-semibold text-right">Smallest to biggest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...summary.years].reverse().map(y => (
                      <tr key={y.year} onClick={() => { setYear(y.year); setQ(''); setShown(100); document.getElementById('every-job')?.scrollIntoView({ behavior: 'smooth' }) }}
                        className="border-b border-ink-50 hover:bg-ink-50 cursor-pointer">
                        <td className="px-5 py-2.5 font-semibold text-ink-900">{y.year}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{y.count}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(y.total)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold">{money(y.median)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(y.average)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-ink-600 whitespace-nowrap">{money(y.smallest)} to {money(y.largest)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <dl className="px-5 py-4 grid sm:grid-cols-2 gap-x-8 gap-y-2 text-xs text-ink-600 border-t border-ink-100">
                <div><dt className="inline font-semibold text-ink-800">Jobs billed: </dt><dd className="inline">how many invoices and sales receipts went out that year.</dd></div>
                <div><dt className="inline font-semibold text-ink-800">Total billed: </dt><dd className="inline">all of them added together.</dd></div>
                <div><dt className="inline font-semibold text-ink-800">Typical job: </dt><dd className="inline">half your jobs that year were priced below this and half above. It is the best picture of a normal job.</dd></div>
                <div><dt className="inline font-semibold text-ink-800">Average job: </dt><dd className="inline">total billed divided by jobs billed. When it is far above the typical job, a few big jobs brought in a large share of the year.</dd></div>
              </dl>
            </div>

            <div className="bg-white border border-ink-100 rounded-xl shadow-sm overflow-hidden min-w-0">
              <h2 className="px-5 pt-4 pb-2 text-sm font-bold text-ink-900">Customers</h2>
              {/* ⚠️ table-fixed: a long customer name truncates instead of
                  pushing the money columns out past the card (23 Dec). */}
              <table className="w-full text-sm table-fixed">
                <colgroup>
                  <col />
                  <col className="w-12" />
                  <col className="w-24" />
                  <col className="w-28" />
                </colgroup>
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-ink-500 border-b border-ink-100">
                    <th className="pl-5 pr-2 py-2 font-semibold">Customer</th>
                    <th className="px-2 py-2 font-semibold text-right">Jobs</th>
                    <th className="px-2 py-2 font-semibold text-right">Average</th>
                    <th className="pl-2 pr-5 py-2 font-semibold text-right">All time</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.customers.slice(0, allCustomers ? undefined : 12).map(c => (
                    <tr key={c.customer} className="border-b border-ink-50 hover:bg-ink-50 cursor-pointer" onClick={() => { setQ(c.customer); setYear('all'); setShown(100) }}>
                      <td className="pl-5 pr-2 py-2 text-ink-900 min-w-0">
                        <div className="font-semibold truncate" title={c.customer}>{c.customer}</div>
                        <div className="text-[11px] text-ink-500">{String(c.first).slice(0, 4)}{String(c.last).slice(0, 4) !== String(c.first).slice(0, 4) ? `–${String(c.last).slice(0, 4)}` : ''}</div>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.count}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(c.average)}</td>
                      <td className="pl-2 pr-5 py-2 text-right tabular-nums font-semibold">{money(c.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {summary.customers.length > 12 && (
                <button type="button" onClick={() => setAllCustomers(v => !v)} className="px-5 py-3 text-xs font-semibold text-brand-700 hover:underline">
                  {allCustomers ? 'Show the top 12' : `Show all ${summary.customers.length}`}
                </button>
              )}
            </div>
          </section>
        )}

        {jobs.length > 0 && (
          <section id="every-job" className="bg-white border border-ink-100 rounded-xl shadow-sm overflow-hidden min-w-0 scroll-mt-4">
            <div className="px-5 pt-4 pb-3 flex items-center gap-3 flex-wrap">
              <h2 className="text-sm font-bold text-ink-900 mr-auto">Every job</h2>
              <input value={q} onChange={e => { setQ(e.target.value); setShown(100) }} placeholder="Search customer or work"
                className="text-sm rounded-lg px-3 py-1.5 border border-ink-200 w-56 focus:outline-none focus:ring-1 focus:ring-brand-500" />
              <select value={year} onChange={e => { setYear(e.target.value); setShown(100) }}
                className="text-sm rounded-lg px-3 py-1.5 border border-ink-200 bg-white">
                <option value="all">All years</option>
                {jobYears.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <p className="px-5 pb-2 text-xs text-ink-500">
              {filtered.length.toLocaleString()} job{filtered.length === 1 ? '' : 's'} · {money(filteredTotal)}
              {filtered.length ? ` · average ${money(filteredTotal / filtered.length)}` : ''}
              {q && <button type="button" onClick={() => setQ('')} className="ml-2 text-brand-700 font-semibold hover:underline">Clear search</button>}
              {data?.leftOut > 0 && <span className="block mt-1">{data.leftOut} rental and reimbursement invoice{data.leftOut === 1 ? ' is' : 's are'} left out, because they bill back a cost and are not jobs.</span>}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-ink-500 border-b border-ink-100">
                    <th className="px-5 py-2 font-semibold">Date</th>
                    <th className="px-3 py-2 font-semibold">Customer</th>
                    <th className="px-3 py-2 font-semibold">Work</th>
                    <th className="px-5 py-2 font-semibold text-right">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, shown).map(j => (
                    <tr key={j.id} className="border-b border-ink-50 align-top">
                      <td className="px-5 py-2 whitespace-nowrap tabular-nums text-ink-600">{j.txn_date}</td>
                      <td className="px-3 py-2 text-ink-900 font-medium">{j.customer || 'No customer'}</td>
                      <td className="px-3 py-2 text-ink-700 max-w-[22rem]">
                        <div className="line-clamp-2">{jobWhat(j) || <span className="text-ink-400">No description</span>}</div>
                        {(j.lines?.length ?? 0) > 1 && <div className="text-[11px] text-ink-500">{j.lines.length} lines</div>}
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums font-semibold whitespace-nowrap">
                        {money(j.total, true)}
                        {Number(j.balance) > 0 && <div className="text-[11px] font-normal text-amber-700">{money(j.balance, true)} unpaid</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {filtered.length > shown && (
              <button type="button" onClick={() => setShown(s => s + 200)} className="px-5 py-3 text-xs font-semibold text-brand-700 hover:underline">
                Show more ({(filtered.length - shown).toLocaleString()} left)
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
