import { describe, it, expect } from 'vitest'
import { cleanResume, resumeFileProblem, joinPdfItems, RESUME_MAX_CHARS } from './resume.js'

describe('cleanResume takes contact details out and leaves the work', () => {
  const sample = `Jordan Example
123 Maple Street, Apt 4  Nanaimo BC V9R 6Z8
jordan.example@gmail.com | (250) 555-0142 | linkedin.com/in/jordan-example
• Store manager, Hillside Grocery, 2015 – 2019
• Ran ordering for $45,000 a month in stock, scheduled 22 staff
• Landscaping crew, summers 2012-2014
Phone: +1 250 555 0199`

  const out = cleanResume(sample)

  it('removes email, phone, links and street address', () => {
    expect(out.text).not.toMatch(/@/)
    expect(out.text).not.toMatch(/555/)
    expect(out.text).not.toMatch(/linkedin/i)
    expect(out.text).not.toMatch(/Maple Street/)
    expect(out.text).not.toMatch(/V9R/)
    expect(out.removed.sort()).toEqual(['address', 'email', 'links', 'phone'])
  })

  it('keeps years, money and job lines (known-good strings survive)', () => {
    expect(out.text).toContain('Store manager, Hillside Grocery, 2015 – 2019')
    expect(out.text).toContain('$45,000 a month')
    expect(out.text).toContain('22 staff')
    expect(out.text).toContain('2012-2014')
  })

  it('reports nothing removed when there was nothing to remove', () => {
    expect(cleanResume('Cook, 2018 to 2022. Line and prep.').removed).toEqual([])
  })

  it('caps the length at a whole line', () => {
    const long = Array.from({ length: 400 }, (_, i) => `Line ${i} did a job for a while`).join('\n')
    const c = cleanResume(long)
    expect(c.text.length).toBeLessThanOrEqual(RESUME_MAX_CHARS)
    expect(c.cut).toBe(true)
    expect(c.text.endsWith('a while')).toBe(true)
  })
})

describe('resumeFileProblem', () => {
  const f = (name, size = 1000) => ({ name, size })
  it('accepts pdf, docx and text', () => {
    for (const n of ['cv.pdf', 'Resume.DOCX', 'me.txt']) expect(resumeFileProblem(f(n))).toBeNull()
  })
  it('refuses images, old Word and huge files with a reason', () => {
    expect(resumeFileProblem(f('photo.jpg'))).toMatch(/PDF or Word/)
    expect(resumeFileProblem(f('old.doc'))).toMatch(/\.docx/)
    expect(resumeFileProblem(f('big.pdf', 9e6))).toMatch(/too big/)
  })
})

describe('joinPdfItems keeps lines and words whole', () => {
  const it_ = (str, x, y, width, hasEOL = false) => ({ str, transform: [10, 0, 0, 10, x, y], width, hasEOL })
  it('joins a ligature piece without a space, and spaces real gaps', () => {
    const text = joinPdfItems([
      it_('First aid certi', 0, 100, 60), it_('fi', 60, 100, 5), it_('cate', 65, 100, 18, true),
      it_('Line Cook', 0, 80, 40), it_('2015', 50, 80, 20),
    ])
    expect(text).toBe('First aid certificate\nLine Cook 2015')
  })
  it('a new line on the page starts a new line of text', () => {
    expect(joinPdfItems([it_('Manager', 0, 100, 30), it_('Ran ordering', 0, 85, 50)])).toBe('Manager\nRan ordering')
  })
})
