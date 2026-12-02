import { describe, it, expect } from 'vitest'
import { withDoneMoves } from './path'

const path = { parts: [{ move: 1, steps: [{ id: '1.1' }, { id: '1.2' }] }, { move: 2, steps: [{ id: '2.1' }] }] }
const at = '2026-12-02T10:00:00Z'
describe('a move marked done on the plan', () => {
  it('ticks its own steps and no others', () => {
    const s = withDoneMoves(path, {}, { doneAt: { 1: at } })
    expect(Object.keys(s)).toEqual(['1.1', '1.2'])
    expect(s['1.1'].s).toBe('done')
  })
  it('keeps what they recorded, and what they changed later', () => {
    const s = withDoneMoves(path, { '1.1': { s: 'done', saved: 40, at }, '1.2': { s: 'later', at: '2026-12-02T11:00:00Z' } }, { doneAt: { 1: at } })
    expect(s['1.1'].saved).toBe(40)
    expect(s['1.2'].s).toBe('later')
  })
  it('unmarking takes back only the ticks it made', () => {
    const s = withDoneMoves(path, { '1.1': { s: 'done', at }, '1.2': { s: 'done', via: 'move', at } }, { doneAt: {} })
    expect(Object.keys(s)).toEqual(['1.1'])
  })
  it('changes nothing when progress did not load', () => {
    const st = { '1.1': { s: 'done' } }
    expect(withDoneMoves(path, st, null)).toBe(st)
  })
})
