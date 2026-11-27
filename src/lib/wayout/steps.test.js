import { describe, it, expect, vi, beforeEach } from 'vitest'

const insert = vi.fn(() => Promise.resolve({ error: null }))
vi.mock('../supabase', () => ({ supabase: { from: vi.fn(() => ({ insert })) } }))

// Node test environment: a minimal browser, enough for steps.js.
const store = new Map()
vi.stubGlobal('localStorage', {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  clear: () => store.clear(),
})
vi.stubGlobal('navigator', { webdriver: false })
function at(host) {
  vi.stubGlobal('window', { location: { hostname: host, search: '', pathname: '/' } })
}

describe('steps counter', () => {
  beforeEach(() => { insert.mockClear(); vi.resetModules(); localStorage.clear() })

  it('counts on the real site, once per step and number', async () => {
    at('getunstuckmap.com')
    const { step } = await import('./steps')
    step('check_q', 0); step('check_q', 0); step('check_q', 1)
    expect(insert).toHaveBeenCalledTimes(2)
    const row = insert.mock.calls[0][0]
    expect(Object.keys(row).sort()).toEqual(['n', 'src', 'step', 'visit'])
    expect(row.visit).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('keeps the same visit id across page loads', async () => {
    at('getunstuckmap.com')
    let { step } = await import('./steps'); step('home')
    vi.resetModules(); ({ step } = await import('./steps')); step('enter_open')
    expect(insert.mock.calls[0][0].visit).toBe(insert.mock.calls[1][0].visit)
  })

  it('counts nothing off the real site or for an unknown step', async () => {
    at('localhost')
    let { step } = await import('./steps'); step('home')
    at('getunstuckmap.com')
    vi.resetModules(); ({ step } = await import('./steps')); step('not_a_step')
    expect(insert).not.toHaveBeenCalled()
  })
})
