import { describe, it, expect, vi } from 'vitest'
vi.stubGlobal('Deno', { env: { get: () => '' } })
const { normaliseReport } = await import('../../supabase/functions/_shared/qbo.ts')
const sum = (group, label, value) => ({ type: 'Section', group, Summary: { ColData: [{ value: label }, { value }] } })

describe('QuickBooks reports as Solomon reads them', () => {
  const pl = { Header: { StartPeriod: '2026-10-01', EndPeriod: '2026-10-31' }, Rows: { Row: [
    { type: 'Section', group: 'Income', Header: { ColData: [{ value: 'Income' }, { value: '' }] }, Summary: { ColData: [{ value: 'Total Income' }, { value: '' }] } },
    sum('GrossProfit', 'Gross Profit', '0.00'),
    { type: 'Section', group: 'Expenses', Header: { ColData: [{ value: 'Expenses' }] }, Rows: { Row: [{ type: 'Data', ColData: [{ value: 'Automobile' }, { value: '135.35' }] }] }, Summary: { ColData: [{ value: 'Total Expenses' }, { value: '135.35' }] } },
    sum('NetIncome', 'Net Income', '-135.35'),
  ] } }
  it('keeps the totals that have no rows under them', () => {
    const { lines } = normaliseReport('Profit and Loss', pl)
    const get = n => lines.filter(l => l.label === n).map(l => l.amount)
    expect(get('Net Income')).toEqual([-135.35])
    expect(get('Gross Profit')).toEqual([0])
    expect(get('Total Income')).toEqual([0])
    expect(get('Total Expenses')).toEqual([135.35])
  })
  it('a balance sheet says which day, and that its net income is the year', () => {
    const { text } = normaliseReport('Balance Sheet', { Header: { StartPeriod: '2026-10-01', EndPeriod: '2026-10-31' }, Rows: { Row: [{ type: 'Data', ColData: [{ value: 'Net Income' }, { value: '1642.46' }] }] } })
    expect(text).toContain('as of 2026-10-31')
    expect(text).not.toContain('2026-10-01')
    expect(text).toContain('Net Income (fiscal year to date, not this month)')
  })
  it('adds up cash without inventory or unpaid invoices', () => {
    const row = (value, v) => ({ type: 'Data', ColData: [{ value }, { value: v }] })
    const { lines } = normaliseReport('Balance Sheet', { Rows: { Row: [row('Total Bank Accounts', '2001.00'), row('Undeposited Funds', '2062.52'), row('Inventory Asset', '596.25'), row('Accounts Receivable (A/R)', '5281.52')] } })
    expect(lines.at(-1).amount).toBeCloseTo(4063.52)
    expect(normaliseReport('Balance Sheet', { Rows: { Row: [row('Inventory Asset', '5')] } }).lines).toHaveLength(1)
  })
})
