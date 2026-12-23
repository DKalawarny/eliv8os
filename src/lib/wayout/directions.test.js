import { describe, it, expect } from 'vitest'
import { enforceDirections, directionBlock, choose, chosenDirections, choiceLabel, ALL } from './directions.js'

const raw = {
  directions: [
    { key: 'a', title: 'Small repairs for people you know', from: 'neighbours ask me to fix things', fits: 'You already do this.', asks: 'Evenings.' },
    { key: 'b', title: 'Back to running a shop floor', from: 'ten years in retail', fits: 'You ran the schedule.', asks: 'A new employer.' },
    { key: 'c', title: 'Selling the bread you bake', from: 'I bake every weekend', fits: 'People ask for it.', asks: 'Saturdays.' },
  ],
  lean: 'b',
  lean_why: 'It is the closest to steady pay.',
}

describe('enforceDirections', () => {
  it('keeps two or three, keyed a b c, with the lean mapped', () => {
    const d = enforceDirections(raw, {})
    expect(d.offered.map(x => x.key)).toEqual(['a', 'b', 'c'])
    expect(d.lean).toBe('b')
    expect(d.chosen).toBeNull()
  })

  it('a crisis is passed up, never offered as options', () => {
    expect(enforceDirections({ crisis: true }, {})).toEqual({ crisis: true })
  })

  it('one option is not a choice', () => {
    expect(enforceDirections({ directions: [raw.directions[0]] }, {})).toBeNull()
    expect(enforceDirections(null, {})).toBeNull()
    expect(enforceDirections({ directions: 'x' }, {})).toBeNull()
  })

  it('drops duplicates and titles carrying a number', () => {
    const d = enforceDirections({ directions: [
      raw.directions[0], { ...raw.directions[0] }, { key: 'x', title: 'Earn $2,000 dog walking' }, raw.directions[1],
    ] }, {})
    expect(d.offered.map(x => x.title)).toEqual([raw.directions[0].title, raw.directions[1].title])
    expect(d.offered.map(x => x.key)).toEqual(['a', 'b'])
  })

  it('never more than three', () => {
    const four = [...raw.directions, { key: 'd', title: 'Moving somewhere cheaper' }]
    expect(enforceDirections({ directions: four }, {}).offered).toHaveLength(3)
  })

  it('a lean that is not offered is dropped', () => {
    expect(enforceDirections({ ...raw, lean: 'z' }, {}).lean).toBeNull()
  })

  it('a figure they never gave is scrubbed out of the text', () => {
    const d = enforceDirections({ directions: [
      { ...raw.directions[0], fits: 'You already do this. It pays $3,400 a month.' }, raw.directions[1],
    ] }, { takeHome: '2800' })
    expect(d.offered[0].fits).not.toMatch(/3,400/)
    expect(d.offered[0].fits).toMatch(/already do this/)
  })
})

describe('directionBlock and choosing', () => {
  const d = enforceDirections(raw, {})

  it('is empty until something is chosen, so old plans are written as before', () => {
    expect(directionBlock(d)).toBe('')
    expect(directionBlock(null)).toBe('')
  })

  it('one choice names it, the others, and says the words are ours', () => {
    const b = directionBlock(choose(d, 'b'))
    expect(b).toMatch(/DIRECTION THEY CHOSE/)
    expect(b).toMatch(/words are ours, not theirs/)
    expect(b).toMatch(/They chose:\n {2}- Back to running a shop floor/)
    expect(b).toMatch(/other directions they were shown:[\s\S]*Small repairs/)
  })

  it('"all" lists every direction and no "others"', () => {
    const b = directionBlock(choose(d, ALL))
    expect(b).toMatch(/ALL of them/)
    expect(b).not.toMatch(/other directions/)
    expect(chosenDirections(choose(d, ALL))).toHaveLength(3)
    expect(choiceLabel(choose(d, ALL))).toBe('all of the directions')
  })

  it('an unknown key changes nothing', () => {
    expect(choose(d, 'z')).toBe(d)
  })
})

describe('more than one, and their own (22 Dec 2026)', () => {
  const d = enforceDirections(raw, {})
  it('two of three are "more than one", and the third is listed as not chosen', () => {
    const two = choose(d, ['a', 'c'])
    expect(two.chosen).toEqual(['a', 'c'])
    const b = directionBlock(two)
    expect(b).toMatch(/MORE THAN ONE \(2\)/)
    expect(b).toMatch(/other directions they were shown:\n {2}- Back to running a shop floor/)
    expect(choiceLabel(two)).toBe('2 directions')
  })
  it('picking every card is stored as all', () => {
    expect(choose(d, ['a', 'b', 'c']).chosen).toBe(ALL)
  })
  it('their own direction alone is a valid choice, quoted as theirs', () => {
    const answers = { ownDirection: 'Teach guitar on weekends' }
    const own = choose(d, [], true)
    expect(own.chosen).toEqual([])
    const b = directionBlock(own, answers)
    expect(b).toMatch(/direction of their OWN, in their words/)
    expect(b).toMatch(/"Teach guitar on weekends"/)
    expect(choiceLabel(own, answers)).toBe('Teach guitar on weekends')
  })
  it('nothing picked and nothing written changes nothing', () => {
    expect(choose(d, [])).toBe(d)
  })
  it('an old single-key row still reads', () => {
    expect(chosenDirections({ ...d, chosen: 'b' }).map(x => x.key)).toEqual(['b'])
  })
  it('one pick plus their own counts as two', () => {
    expect(choiceLabel(choose(d, ['b'], true), { ownDirection: 'x' })).toBe('2 directions')
  })
})
