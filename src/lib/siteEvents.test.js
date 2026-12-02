import { describe, it, expect } from 'vitest'
import { siteFor, sourceFor, isPublicPath } from './siteEvents'

describe('siteFor', () => {
  it('only the two real hosts send anything', () => {
    expect(siteFor('eliv8os.com')).toBe('eliv8')
    expect(siteFor('www.getunstuckmap.com')).toBe('unstuck')
    expect(siteFor('localhost')).toBe(null)
    expect(siteFor('growthos.dkalawarny.workers.dev')).toBe(null)
    expect(siteFor('leadeos.com')).toBe(null)
  })
})

describe('sourceFor', () => {
  it('keeps only the host, never the full referrer URL', () => {
    expect(sourceFor('', 'https://www.google.com/search?q=my+debts', 'eliv8os.com')).toBe('google.com')
  })
  it('a utm tag wins over the referrer', () => {
    expect(sourceFor('?utm_source=facebook', 'https://google.com/', 'eliv8os.com')).toBe('facebook')
  })
  it('own site and no referrer are direct', () => {
    expect(sourceFor('', 'https://eliv8os.com/about', 'www.eliv8os.com')).toBe('direct')
    expect(sourceFor('', '', 'eliv8os.com')).toBe('direct')
    expect(sourceFor('', 'not a url', 'eliv8os.com')).toBe('direct')
  })
})

describe('isPublicPath', () => {
  it('counts the public pages, both Unstuck spellings', () => {
    for (const p of ['/', '/pricing', '/about/', '/answers/cash-flow', '/vs/jobber', '/for/roofing',
                     '/demo', '/signup', '/start', '/wayout/start', '/stuck/divorce', '/wayout/stuck/divorce', '/enter'])
      expect(isPublicPath(p), p).toBe(true)
  })
  it('never counts the app, a plan, or a path with a token in it', () => {
    for (const p of ['/dashboard', '/advisor', '/onboarding', '/plan', '/wayout/plan', '/path', '/play/1',
                     '/wayout', '/questions', '/history', '/account', '/invite', '/invite/abc123', '/staff/tok',
                     '/settings/billing', '/reset-password'])
      expect(isPublicPath(p), p).toBe(false)
  })
})
