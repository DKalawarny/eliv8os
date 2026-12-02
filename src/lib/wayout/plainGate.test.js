import { describe, it, expect } from 'vitest'
import { forReaders } from './mapContract'

describe('our word "gate" never reaches a reader', () => {
  it('says the move is done instead', () => {
    expect(forReaders('Once move one\'s gate is met')).toBe('Once move one is done')
    expect(forReaders('After move 2’s gate has been passed, call them')).toBe('After move 2 is done, call them')
    expect(forReaders('Gate one is cleared')).toBe('Move one is done')
  })
  it('leaves a real gate alone', () => {
    for (const x of ['Fix the garden gate', 'The gate is locked', 'Meet at gate 3 at noon', 'Sell the gate to a neighbour']) expect(forReaders(x)).toBe(x)
  })
})
