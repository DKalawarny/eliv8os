// 🔴 26 Nov 2026: a deploy from a fresh git worktree had no .env.local, so the
// build quietly fell back to https://placeholder.supabase.co (src/lib/supabase.js)
// and both live sites lost sign-in and saving until a redeploy. This runs between
// the build and the upload and refuses to ship a bundle without the real project.
import { readdirSync, readFileSync } from 'node:fs'
const dir = 'dist/assets'
const js = readdirSync(dir).filter(f => f.endsWith('.js'))
const all = js.map(f => readFileSync(`${dir}/${f}`, 'utf8'))
const placeholder = js.filter((f, i) => all[i].includes('placeholder.supabase.co'))
const real = all.some(s => s.includes('ufhduewbamnmoiksqgfq.supabase.co'))
if (!real) {
  console.error('[check-dist-env] STOP: the build has no real Supabase address. Is .env.local in this folder?')
  if (placeholder.length) console.error('[check-dist-env] placeholder found in', placeholder.join(', '))
  process.exit(1)
}
console.log('[check-dist-env] real Supabase address in the build, ok')
