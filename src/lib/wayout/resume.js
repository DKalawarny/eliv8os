/**
 * ⭐⭐ READ A RÉSUMÉ ON THEIR DEVICE. THE FILE NEVER LEAVES IT.
 *
 * Daniel, 22 Dec 2026: "could you upload it and just pull the text and use it
 * then delete?" Better than that: nothing is uploaded at all. The browser
 * reads the PDF or Word file, we keep the text, and the file is gone when the
 * page closes. What gets saved is exactly the text they see in the box, which
 * they can edit, the same as anything they type.
 *
 * ⚠️ PDF, Word (.docx) and plain text ONLY. The shared extractor also reads
 * images, but through a model call on the Eliv8 side; a photo of a résumé
 * would spend money and then be refused for an Unstuck account. A clear "use
 * a PDF or Word file" at the door beats a failure after the wait.
 *
 * ⭐ CONTACT DETAILS COME OUT BEFORE THEY SEE IT. A plan has no use for their
 * email, phone number, street address or profile links, and those are the
 * parts of a résumé that are actually sensitive. Removing them is the one edit
 * we make, and the box says that it was made.
 */

/** About two pages of résumé. More than that is history the plan cannot use. */
export const RESUME_MAX_CHARS = 4000
export const RESUME_MAX_BYTES = 5 * 1024 * 1024

const OK_EXT = ['.pdf', '.docx', '.txt', '.md']

export function resumeFileProblem(file) {
  if (!file) return 'No file was chosen.'
  const name = (file.name || '').toLowerCase()
  if (name.endsWith('.doc')) return 'That is an older Word file. Open it and save it as .docx or PDF, then try again.'
  if (name.endsWith('.pages')) return 'That is a Pages file. Export it as a PDF, then try again.'
  if (!OK_EXT.some(e => name.endsWith(e))) return 'Use a PDF or Word (.docx) file.'
  if (file.size > RESUME_MAX_BYTES) return 'That file is too big. A résumé is usually under 1 MB; try a PDF version.'
  return null
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
// Links: anything with a scheme or www, plus bare profile hosts people paste.
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:linkedin|github|facebook|instagram|twitter|x)\.com\/\S*/gi
// Phone numbers: 10+ digits with the usual separators, optional +country code.
// ⚠️ Needs at least 10 digits, so "2015 - 2019" and "$45,000" are left alone.
const PHONE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g
// A street line: a house number, a name, and a street word. Postal and ZIP
// codes too. Deliberately narrow: a missed address is a small leak the person
// can still delete; a wrongly removed job title is a worse plan.
const STREET = /\b\d{1,6}\s+(?:[A-Z][\w'.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Boulevard|Blvd|Way|Court|Ct|Crescent|Cres|Place|Pl|Highway|Hwy|Terrace|Trail|Circle)\b\.?(?:[,\s]+(?:Apt|Unit|Suite|#)\s*\w+)?/g
const CA_POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi
const UK_POSTAL = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/g

/**
 * Tidy extracted text and take the contact details out.
 * Returns { text, removed } where `removed` names what was taken out, so the
 * screen can say so.
 */
export function cleanResume(raw) {
  let text = String(raw ?? '')
  const removed = new Set()
  const strip = (re, what) => {
    text = text.replace(re, () => { removed.add(what); return ' ' })
  }
  strip(EMAIL, 'email')
  strip(LINK, 'links')
  strip(PHONE, 'phone')
  strip(STREET, 'address')
  strip(CA_POSTAL, 'address')
  strip(UK_POSTAL, 'address')

  text = text
    .replace(/\r/g, '')
    .replace(/[•▪●◦■□►▸]\s*/g, '\n- ')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ +([,.;:])/g, '$1')
    // Orphaned separators left where a phone or email sat: " | | ".
    // ⚠️ Spaces and tabs only: eating a newline here joined the line after a
    // removed address onto it.
    .replace(/(?:[ \t]*[|·,][ \t]*){2,}/g, ' ')
    .replace(/^[ \t]*[|·,;:][ \t]*/gm, '')
    .replace(/[ \t]*[|·][ \t]*$/gm, '')
    .replace(/^[\s|·,-]+$/gm, '')
    .replace(/\n{2,}(- )/g, '\n$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  let cut = false
  if (text.length > RESUME_MAX_CHARS) {
    // Cut at a line end so the last line is whole.
    const at = text.lastIndexOf('\n', RESUME_MAX_CHARS)
    text = text.slice(0, at > RESUME_MAX_CHARS * 0.6 ? at : RESUME_MAX_CHARS).trim()
    cut = true
  }
  return { text, removed: [...removed], cut }
}

/**
 * Read the file in the browser and return cleaned text.
 * Throws an Error with a sentence a person can act on.
 */
export async function readResume(file) {
  const problem = resumeFileProblem(file)
  if (problem) throw new Error(problem)
  let text
  try {
    if ((file.name || '').toLowerCase().endsWith('.pdf')) {
      text = await pdfText(file)
    } else {
      // ⚠️ Lazy: mammoth is large and most people never press this.
      const { extractText } = await import('../knowledgeExtract')
      const out = await extractText(file)
      if (out.status !== 'ready') throw new Error(out.reason)
      text = out.text
    }
  } catch (err) {
    console.warn('[resume]', err)
    throw new Error(/password/i.test(err?.message ?? '')
      ? 'That PDF is password-protected. Save a copy without the password and try again.'
      : 'That file could not be read. Try a PDF or Word version.')
  }
  const cleaned = cleanResume(text)
  if (cleaned.text.replace(/\W/g, '').length < 40) {
    throw new Error('No text came out of that file. If it is a scan or a photo, type a few lines about your work instead.')
  }
  return cleaned
}

/**
 * 🔴 THE SHARED PDF READER JOINS EVERY PIECE WITH A SPACE, which is fine for a
 * search index and wrong for a page someone reads back: a résumé came out as
 * one run-on line, and "certificate" as "certi fi cate" (the "fi" ligature is
 * its own piece). This one keeps the line breaks the PDF marks and only adds a
 * space where there is a real gap between two pieces on the page.
 */
async function pdfText(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url')).default
  }
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
  const pages = []
  for (let i = 1; i <= Math.min(doc.numPages, 6); i += 1) {
    const { items } = await (await doc.getPage(i)).getTextContent()
    pages.push(joinPdfItems(items))
  }
  return pages.join('\n\n')
}

/** Exported for the test. `items` are pdf.js text items. */
export function joinPdfItems(items) {
  let out = ''
  let prev = null
  for (const it of items ?? []) {
    const str = it?.str ?? ''
    if (prev && !prev.hasEOL && str) {
      const prevEnd = (prev.transform?.[4] ?? 0) + (prev.width ?? 0)
      const x = it.transform?.[4] ?? 0
      const sameLine = Math.abs((it.transform?.[5] ?? 0) - (prev.transform?.[5] ?? 0)) < 2
      const size = Math.abs(it.transform?.[0] ?? 10) || 10
      if (!sameLine) out += '\n'
      else if (x - prevEnd > size * 0.15 && !/\s$/.test(out) && !/^\s/.test(str)) out += ' '
    }
    out += str
    if (it?.hasEOL) out += '\n'
    prev = it
  }
  return out
}
