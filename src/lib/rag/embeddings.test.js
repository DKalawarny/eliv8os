import { describe, it, expect } from 'vitest'
import { planBatches } from './embeddings'

const s = n => 'x'.repeat(n)

describe('planBatches', () => {
  it('keeps short chunks four to a call', () => {
    const b = planBatches([s(300), s(300), s(300), s(300), s(300)])
    expect(b.map(x => x.length)).toEqual([4, 1])
  })

  it('sends long chunks two at a time (the 23 Dec 546: four chunks, 5,124 chars)', () => {
    const b = planBatches([s(1492), s(1405), s(368), s(1337), s(1423)])
    for (const batch of b) expect(batch.join('').length).toBeLessThanOrEqual(3000)
    expect(b.flat().length).toBe(5)
  })

  it('lets one oversized chunk travel alone rather than dropping it', () => {
    const b = planBatches([s(5000), s(100)])
    expect(b.map(x => x.length)).toEqual([1, 1])
  })

  it('preserves order', () => {
    const texts = ['a', s(2900), 'b', 'c']
    expect(planBatches(texts).flat()).toEqual(texts)
  })
})
