/**
 * ⭐⭐ THE CHECK-IN EMAIL, ON BRAND (Daniel, 10 Nov 2026: "this email isn't
 * really on brand, it should be something like how kinwove emails are").
 *
 * Same build as kinwove's emailWrap: a brand bar, a small label, one big line,
 * a card for the thing they are on, one button, a soft footer. In Unstuck's
 * colours: cream paper, deep ink, the green and the sun dot from the site.
 *
 * ⚠️ Pure, no Deno APIs, so it can be rendered and checked on a Mac.
 * ⚠️ Inline styles and tables only: Gmail strips <style>, fonts and position.
 * ⚠️ No "I", no sign-off, no name at the bottom: nobody is on the other end
 *    and the email must never imply a person (project rule).
 * ⚠️ No dashes in anything a person reads (titles come from their plan and can
 *    carry them, so they are cleaned here).
 */
import type { Step } from '../_shared/pathNext.ts'

export const SITE = 'https://getunstuckmap.com'

/** The PATH look (wayout.css .wayout__path, Nov 2026): bright green, chunky
 *  bottom edges, white cards, heavy type.
 *  ⭐ 4 Dec 2026: white and a neutral grey, not cream. Outlook dark mode turns
 *  cream into a muddy olive; neutral greys darken to a clean grey. ⚠️ Borders, not box-shadow, make the
 *  chunky edge: Outlook and some Gmail views drop box-shadow. */
const C = {
  page: '#F1F2F0', paper: '#FFFFFF', ink: '#23301F', soft: '#5F6956',
  green: '#17994B', greenD: '#0F7036', greenSoft: '#DDF6E5', brand: '#117A38',
  amber: '#FFB020', amberD: '#D98500', sun: '#FFB020', sunInk: '#8A5A06',
  sky: '#2E9BF0', skyD: '#1C74BA', line: '#E3E5E1', track: '#ECEEEA',
}
const FONT = "Figtree,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

export function esc(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Their plan's words, readable: no dashes, one full stop at the end. */
export function plain(s: string, stop = false): string {
  let t = String(s ?? '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+-\s+/g, ', ').replace(/\s+/g, ' ').trim()
  if (stop && t && !/[.!?]$/.test(t)) t += '.'
  return t
}

export interface Parts {
  subject: string
  eyebrow: string
  heading: string
  intro?: string
  card?: { label: string; title: string; sub?: string; pill?: string }
  /** Steps done of total, drawn as the path's green bar. */
  progress?: { done: number; total: number }
  body: string
  cta: string
  link: string
}

export function emailHtml(p: Parts, first: string, stopLink: string): string {
  const link = esc(p.link)
  // ⭐ The whole card is a link to the same place as the button (Daniel, 26 Nov:
  // "is it clickable?"). People tap the thing they are reading, not the button.
  const card = p.card ? `
    <tr><td style="padding:0 28px 20px">
      <a class="um-ink" href="${link}" style="display:block;text-decoration:none;color:${C.ink}">
      <table class="um-card" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ffffff;border:2px solid ${C.line};border-bottom-width:5px;border-radius:20px">
        <tr>
          <td width="64" valign="top" style="padding:18px 0 18px 16px">
            <div style="width:56px;height:52px;line-height:52px;border-radius:50%;background:${C.amber};border-bottom:5px solid ${C.amberD};color:#ffffff;text-align:center;font-size:22px;font-weight:900">&#9654;&#xFE0E;</div>
          </td>
          <td valign="middle" style="padding:16px 18px 16px 14px">
            <div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;font-weight:900;color:${C.amberD};margin:0 0 4px">${esc(p.card.label)}</div>
            <div class="um-ink" style="font-size:19px;line-height:1.3;font-weight:900;color:${C.ink}">${esc(p.card.title)}</div>
            ${p.card.sub ? `<div class="um-soft" style="font-size:15px;line-height:1.5;font-weight:600;color:${C.soft};margin-top:6px">${esc(p.card.sub)}</div>` : ''}
            ${p.card.pill ? `<div style="margin-top:10px"><span style="display:inline-block;background:#E3F1FD;color:${C.skyD};font-size:13px;font-weight:800;border-radius:999px;padding:4px 12px">${esc(p.card.pill)}</span></div>` : ''}
          </td>
        </tr>
      </table>
      </a>
    </td></tr>` : ''
  const pct = p.progress && p.progress.total ? Math.max(4, Math.min(100, Math.round(100 * p.progress.done / p.progress.total))) : 0
  const bar = pct ? `
    <tr><td style="padding:0 28px 20px">
      <div class="um-soft" style="font-size:13px;font-weight:800;color:${C.soft};margin:0 0 6px">${p.progress!.done} of ${p.progress!.total} steps done</div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.track};border-radius:999px"><tr>
        <td width="${pct}%" style="background:${C.green};border-radius:999px;height:14px;font-size:0;line-height:0">&nbsp;</td>
        ${pct < 100 ? '<td style="font-size:0;line-height:0">&nbsp;</td>' : ''}
      </tr></table>
    </td></tr>` : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  .um-page { background: #141C16 !important; }
  .um-paper { background: #1D2820 !important; border-color: #2F3E33 !important; }
  .um-card { background: #26342A !important; border-color: #3A4C3E !important; }
  .um-ink { color: #F5F1E6 !important; }
  .um-soft { color: #C5CEBF !important; }
  .um-brand { color: #6FD394 !important; }
  .um-rule { border-color: #2F3E33 !important; }
}
[data-ogsb] .um-page { background: #141C16 !important; }
[data-ogsb] .um-paper { background: #1D2820 !important; }
[data-ogsb] .um-card { background: #26342A !important; }
[data-ogsc] .um-ink { color: #F5F1E6 !important; }
[data-ogsc] .um-soft { color: #C5CEBF !important; }
[data-ogsc] .um-brand { color: #6FD394 !important; }
</style>
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@600;800;900&display=swap" rel="stylesheet"><title>${esc(p.subject)}</title></head>
<body class="um-page" style="margin:0;padding:0;background:${C.page}">
<table class="um-page" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.page}">
<tr><td align="center" style="padding:24px 12px">
  <table class="um-paper um-ink" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:${C.paper};border:2px solid ${C.line};border-bottom-width:5px;border-radius:24px;font-family:${FONT};color:${C.ink}">
    <tr><td class="um-rule" style="padding:22px 28px 18px;border-bottom:2px solid ${C.line}">
      <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${C.sun};vertical-align:middle;margin-right:8px"></span><span class="um-brand" style="font-size:17px;font-weight:900;color:${C.brand};vertical-align:middle">Unstuck Map</span>
    </td></tr>
    <tr><td style="padding:26px 28px 0">
      <div style="display:inline-block;background:${C.greenSoft};color:${C.greenD};font-size:11px;letter-spacing:1.6px;text-transform:uppercase;font-weight:900;border-radius:999px;padding:5px 12px;margin:0 0 12px">${esc(p.eyebrow)}</div>
      <h1 class="um-ink" style="font-size:28px;line-height:1.12;font-weight:900;letter-spacing:-0.5px;margin:0 0 12px;color:${C.ink}">${esc(p.heading)}</h1>
      <p class="um-soft" style="font-size:16px;line-height:1.6;font-weight:600;color:${C.soft};margin:0 0 20px">Hi ${esc(first)}.${p.intro ? ` ${esc(p.intro)}` : ''}</p>
    </td></tr>
    ${bar}
    ${card}
    <tr><td style="padding:0 28px">
      <p class="um-ink" style="font-size:16px;line-height:1.6;font-weight:600;color:${C.ink};margin:0 0 20px">${esc(p.body)}</p>
      <a href="${link}" style="display:block;text-align:center;background:${C.green};color:#ffffff;text-decoration:none;font-size:17px;font-weight:900;border-radius:16px;padding:16px 20px;border-bottom:5px solid ${C.greenD}">${esc(p.cta)}</a>
    </td></tr>
    <tr><td style="padding:28px 28px 26px">
      <div class="um-soft um-rule" style="border-top:2px solid ${C.line};padding-top:16px;font-size:12px;line-height:1.7;font-weight:600;color:${C.soft}">
        You get these because you have a plan on Unstuck Map. Unstuck Map is a planning tool, not legal, financial or tax advice. Every choice is yours.<br>
        <a class="um-brand" href="${SITE}" style="color:${C.greenD};text-decoration:none;font-weight:800">getunstuckmap.com</a> &middot; <a class="um-soft" href="${stopLink}" style="color:${C.soft};text-decoration:underline">Stop these check-ins</a>
      </div>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`
}

export function emailText(p: Parts, first: string, stopLink: string): string {
  const card = p.card ? `${p.card.label}: ${p.card.title}\n${p.card.sub ? `${p.card.sub}\n` : ''}${p.card.pill ? `${p.card.pill}\n` : ''}\n` : ''
  return `Hi ${first}.${p.intro ? ` ${p.intro}` : ''}\n\n${card}${p.body}\n\n${p.cta}: ${p.link}\n\nStop these check-ins: ${stopLink}\n`
}

/** The page someone sees after the one-click stop. Same look as the email. */
export function stoppedPage(): string {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Check-ins stopped</title>
<body style="margin:0;background:${C.page};font-family:${FONT};color:${C.ink}">
<div style="max-width:460px;margin:12vh auto;padding:0 16px">
  <div style="background:${C.paper};border-radius:22px;padding:28px 28px 30px">
    <div><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${C.sun};margin-right:8px"></span><b style="color:${C.brand}">Unstuck Map</b></div>
    <h1 style="font-size:24px;margin:22px 0 10px">That's stopped.</h1>
    <p style="font-size:16px;line-height:1.6;color:${C.soft};margin:0 0 22px">No more check-ins. Your plan is untouched and still there whenever you want it.</p>
    <a href="${SITE}/plan" style="display:inline-block;background:${C.green};color:#fff;text-decoration:none;font-weight:900;border-radius:16px;padding:14px 24px;border-bottom:5px solid ${C.greenD}">Open your plan</a>
  </div>
</div></body>`
}

/**
 * ⭐ WHAT THEY HAVE ALREADY DONE, IN ONE LINE. Evidence, not encouragement:
 * a count and a date they cannot argue with. Nothing when nothing is done.
 */
export function alreadyDone(doneDates: string[]): string | null {
  if (!doneDates.length) return null
  const last = doneDates.map(d => Date.parse(d)).sort((a, b) => b - a)[0]
  const when = new Date(last).toLocaleDateString('en-CA', { day: 'numeric', month: 'long' })
  return doneDates.length === 1
    ? `You finished a move on ${when}.`
    : `You have finished ${doneDates.length} moves so far, the last on ${when}.`
}

/**
 * A check-in about a MOVE, for someone not on the path. Escalates toward
 * offering to stop, never toward asking harder.
 */
export function composeMove(title: string, gate: string, count: number, record: string | null): Omit<Parts, 'link'> & { link?: string } {
  const t = plain(title)
  const card = { label: 'You are on', title: t, sub: gate ? `It is done when: ${plain(gate, true)}` : undefined }
  /**
   * ⭐ THE FIRST ONE, THE DAY AFTER THE PLAN (Daniel, 26 Nov 2026: "we need it
   * ways sooner"). Someone is most ready the day they make the plan; a week
   * later they have forgotten it exists. It points at the PATH, which builds
   * itself on open, because the path is where the small first step lives.
   */
  if (count === 0) {
    return {
      subject: 'Your first step is ready', eyebrow: 'Your plan', heading: 'Start with one small step',
      intro: 'You already took the first step: you looked honestly at where you are and made a plan.', card,
      body: 'Your path breaks this move into small steps. Open it, do the first one, and tap it when it is done.',
      cta: 'Start step one', link: `${SITE}/path`,
    }
  }
  /**
   * ⭐ ONCE A MONTH, FOR GOOD (Daniel, 26 Nov 2026: "shouldn't stop after 6,
   * just goes to once a month"). Never a guilt line: the plan waits, and a
   * changed life is a reason to rework it, not a failure.
   */
  if (count >= 6) {
    return {
      subject: 'Your plan is still here', eyebrow: 'Once a month', heading: 'Your plan is still here',
      intro: record ?? 'Nothing is lost while you are away.', card,
      body: 'Life changes. If yours has, open your plan and write what is different under the move, and it gets reworked around what is true now. If not, pick up where you left off.',
      cta: 'Open your plan',
    }
  }
  if (count >= 4) {
    return {
      subject: 'Should these check-ins stop?', eyebrow: 'A check-in', heading: 'Should these check-ins stop?',
      intro: 'Nothing has changed on your plan for a while.', card,
      body: `If this move stalled, open your plan and write what got in the way under it. The move gets reworked around it. If you would rather not get these, the link at the bottom stops them for good.${count === 5 ? ' Otherwise they come once a month from now on.' : ''}`,
      cta: 'Open your plan',
    }
  }
  if (count >= 2) {
    return {
      subject: `Still on: ${t}`, eyebrow: 'Your check-in', heading: 'Still on this move? That is normal.',
      intro: 'Some moves take longer than others.', card,
      body: 'If something changed, write it under the move and it gets rewritten around what is true now.',
      cta: 'Open your plan',
    }
  }
  return {
    subject: `How's "${t}" going?`, eyebrow: 'Your check-in', heading: 'How is your move going?',
    intro: record ?? undefined, card,
    body: 'When you get there, tick it off on your plan. Stuck on one part? Ask in the box under the move. Every step you finish stays on your plan, so even ten minutes counts.',
    cta: 'Open your plan',
  }
}

/** A check-in for someone on the PATH: the one step, linked straight to it. */
export function composePath(p: { due: Step | null; next: Step | null; done: number; total: number }, count: number): Omit<Parts, 'link'> & { step: Step | null } {
  // The count shows as the green bar; no sentence repeating it.
  const record: string | undefined = undefined
  const progress = p.done && p.total ? { done: p.done, total: p.total } : undefined
  const mins = (s: Step) => (s.minutes ? `About ${s.minutes} minutes` : undefined)
  if (count >= 6 && !p.due) {
    const s = p.next
    return {
      subject: 'Your path is still here', eyebrow: 'Once a month', heading: 'Your path is still here',
      intro: record ?? 'Nothing is lost while you are away.',
      card: s ? { label: 'Next step', title: plain(s.title), pill: mins(s) } : undefined,
      body: 'Pick up at this step whenever you are ready. If your life has changed, open it and tap "It didn\'t work", and the path moves on.',
      cta: 'Open this step', step: s, progress,
    }
  }
  if (count >= 4 && count < 6) {
    const s = p.due ?? p.next
    return {
      subject: 'Should these check-ins stop?', eyebrow: 'A check-in', heading: 'Should these check-ins stop?',
      intro: `${record ? `${record} ` : ''}Nothing has moved on your path for a while.`,
      card: s ? { label: 'Next step', title: plain(s.title) } : undefined,
      body: `If a step cannot happen, open it and tap "It didn't work". The path moves on without it. If you would rather not get these, the link at the bottom stops them for good.${count === 5 ? ' Otherwise they come once a month from now on.' : ''}`,
      cta: 'Open your path', step: s, progress,
    }
  }
  if (p.due) {
    return {
      subject: `It's time: ${plain(p.due.title)}`, eyebrow: 'You asked to be reminded', heading: 'The day has come for this step',
      intro: record,
      card: { label: 'Your step', title: plain(p.due.title), sub: p.due.why ? plain(p.due.why, true) : undefined, pill: mins(p.due) },
      body: 'Open your path and tap it once it is done.',
      cta: 'Open this step', step: p.due, progress,
    }
  }
  const s = p.next!
  // ⭐ The first one, the day after the plan: same step, a start line.
  if (count === 0) {
    return {
      subject: `Your first step: ${plain(s.title)}`, eyebrow: 'Your plan', heading: 'Start with one small step',
      intro: record ?? 'You already took the first step: you looked honestly at where you are and made a plan.',
      card: { label: 'Next step', title: plain(s.title), sub: s.why ? plain(s.why, true) : undefined, pill: mins(s) },
      body: 'Tap it on your path when it is done.',
      cta: 'Open this step', step: s, progress,
    }
  }
  if (count >= 2) {
    return {
      subject: `Still waiting: ${plain(s.title)}`, eyebrow: 'Your check-in', heading: 'Your next step is still here',
      intro: record,
      card: { label: 'Next step', title: plain(s.title), pill: mins(s) },
      body: 'If it cannot happen, open it and tap "It didn\'t work". The path moves on, and nothing is lost.',
      cta: 'Open this step', step: s, progress,
    }
  }
  return {
    subject: `Your next step: ${plain(s.title)}`, eyebrow: 'Your check-in', heading: 'Your next step is ready',
    intro: record,
    card: { label: 'Next step', title: plain(s.title), sub: s.why ? plain(s.why, true) : undefined, pill: mins(s) },
    body: 'Tap it on your path when it is done. Every step you finish stays on your path, so even ten minutes counts.',
    cta: 'Open this step', step: s, progress,
  }
}
