import { describe, it, expect } from 'vitest'
import { splitByColumn, trimEmptyLead, jobRow, periodLabel } from '../../supabase/functions/_shared/qboHistory.ts'

// The shape QuickBooks returns for ProfitAndLoss?summarize_column_by=Year:
// column 0 is the account, then one column per year, then "Total".
const col = (title, start, end) => ({ ColTitle: title, MetaData: [{ Name: 'StartDate', Value: start }, { Name: 'EndDate', Value: end }] })
const cells = (label, ...v) => [{ value: label }, ...v.map(x => ({ value: x }))]
const report = {
  Columns: { Column: [
    { ColTitle: '', ColType: 'Account' },
    col('2023', '2023-01-01', '2023-12-31'),
    col('2024', '2024-01-01', '2024-12-31'),
    col('2025', '2025-01-01', '2025-12-31'),
    { ColTitle: 'Total', ColType: 'Money' },
  ] },
  Rows: { Row: [
    { type: 'Section', group: 'Income', Header: { ColData: cells('Income', '', '', '', '') },
      Rows: { Row: [{ type: 'Data', ColData: cells('4000 Cleaning Sales', '', '90,000.00', '120,000.00', '210,000.00') }] },
      Summary: { ColData: cells('Total Income', '', '90000.00', '120000.00', '210000.00') } },
    { type: 'Section', group: 'COGS', Header: { ColData: cells('Cost of Goods Sold', '', '', '', '') },
      Rows: { Row: [{ type: 'Data', ColData: cells('5410 Subcontractors', '', '', '18000.00', '18000.00') }] },
      Summary: { ColData: cells('Total Cost of Goods Sold', '', '', '18000.00', '18000.00') } },
    { type: 'Section', group: 'GrossProfit', Summary: { ColData: cells('Gross Profit', '', '90000.00', '102000.00', '192000.00') } },
    { type: 'Section', group: 'Expenses', Header: { ColData: cells('Expenses', '', '', '', '') },
      Rows: { Row: [{ type: 'Data', ColData: cells('5000 Advertising', '', '5000.00', '8000.00', '13000.00') }] },
      Summary: { ColData: cells('Total Expenses', '', '5000.00', '8000.00', '13000.00') } },
    { type: 'Section', group: 'NetIncome', Summary: { ColData: cells('Net Income', '', '85000.00', '94000.00', '179000.00') } },
  ] },
}

describe('company history from a multi-year QuickBooks P&L', () => {
  const rows = splitByColumn(report)

  it('makes one row per period and never one for the Total column', () => {
    expect(rows.map(r => r.label)).toEqual(['2023', '2024', '2025'])
    expect(rows[2]).toMatchObject({ period_start: '2025-01-01', period_end: '2025-12-31' })
  })

  it('reads each total from its own column', () => {
    expect(rows[2]).toMatchObject({ income: 120000.00, cogs: 18000.00, gross_profit: 102000.00, expenses: 8000.00, net_income: 94000.00 })
    expect(rows[1]).toMatchObject({ income: 90000, cogs: 0, expenses: 5000, net_income: 85000 })
  })

  it('keeps every account line with its section, skipping blanks', () => {
    expect(rows[2].lines).toContainEqual({ section: 'Income', label: '4000 Cleaning Sales', amount: 120000.00 })
    expect(rows[2].lines).toContainEqual({ section: 'COGS', label: '5410 Subcontractors', amount: 18000.00 })
    expect(rows[1].lines.find(l => l.section === 'COGS')).toBeUndefined()
  })

  it('drops empty years before the books started, never empty years after', () => {
    expect(trimEmptyLead(rows).map(r => r.label)).toEqual(['2024', '2025'])
    const gap = [{ ...rows[1] }, { ...rows[0] }, { ...rows[2] }]
    expect(trimEmptyLead(gap)).toHaveLength(3)
  })
})

describe('period labels', () => {
  it('reads like a year or a month, and says when it is partial', () => {
    expect(periodLabel('2019-01-01', '2019-12-31')).toBe('2019')
    expect(periodLabel('2026-01-01', '2026-12-24')).toBe('2026 (to Dec 24)')
    expect(periodLabel('2026-09-01', '2026-09-30')).toBe('Sep 2026')
    expect(periodLabel('2026-12-01', '2026-12-24')).toBe('Dec 2026 (to Dec 24)')
    expect(periodLabel('2024-02-01', '2024-02-29')).toBe('Feb 2024')
    expect(periodLabel('2026-01-01', '2026-01-31')).toBe('Jan 2026')
  })
})

describe('a job from an invoice', () => {
  it('keeps the customer, the lines and the price', () => {
    const j = jobRow({
      Id: '77', TxnDate: '2024-06-03', DocNumber: '1042', TotalAmt: 472.5, Balance: 0,
      CustomerRef: { value: '9', name: 'Example Strata' },
      Line: [
        { DetailType: 'SalesItemLineDetail', Description: 'Move-out clean, 2 bed', Amount: 450,
          SalesItemLineDetail: { ItemRef: { name: 'Move-out' }, Qty: 1, UnitPrice: 450 } },
        { DetailType: 'SubTotalLineDetail', Amount: 450 },
      ],
    }, 'invoice', 'c1', 'now')
    expect(j).toMatchObject({ qbo_id: '77', txn_date: '2024-06-03', customer: 'Example Strata', total: 472.5, balance: 0 })
    expect(j.lines).toEqual([{ item: 'Move-out', description: 'Move-out clean, 2 bed', qty: 1, rate: 450, amount: 450 }])
  })
})

describe('pass-through invoices', async () => {
  const { isPassThrough } = await import('./companyHistory.js')
  it('leaves out an invoice that only bills back a rental or reimbursement', () => {
    expect(isPassThrough({ lines: [{ item: 'Rental Income Truck', description: null }] })).toBe(true)
    expect(isPassThrough({ lines: [{ item: 'Expense reimbursement' }] })).toBe(true)
  })
  it('keeps a real job, even one with a rental line on it', () => {
    expect(isPassThrough({ lines: [{ item: 'Cleaning', description: 'Move-out clean' }] })).toBe(false)
    expect(isPassThrough({ lines: [{ item: 'Cleaning' }, { item: 'Rental Income Truck' }] })).toBe(false)
    expect(isPassThrough({ lines: [] })).toBe(false)
  })
})
