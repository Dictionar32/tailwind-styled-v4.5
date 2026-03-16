#!/usr/bin/env node
/**
 * tw split [root] [outDir] — Route-based CSS code splitting (v4.9 production)
 *
 * Benar-benar men-generate CSS per route, bukan hanya placeholder.
 * Mengintegrasikan routeCssCollector + tailwindEngine untuk output CSS nyata.
 *
 * Pipeline:
 *   1. Walk semua page files (App Router & Pages Router)
 *   2. Parse setiap file → extract Tailwind classes
 *   3. Group classes per route (global vs per-page)
 *   4. Generate CSS per chunk (manual atomic CSS, fallback ke placeholder)
 *   5. Write css-manifest.json untuk konsumsi bundler
 *
 * Output:
 *   artifacts/route-css/
 *     _global.css         ← shared classes (layout, components)
 *     index.css           ← /
 *     about.css           ← /about
 *     dashboard.css       ← /dashboard
 *     css-manifest.json   ← { route: cssFile } map
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root   = path.resolve(process.cwd(), process.argv[2] ?? '.')
const outDir = path.resolve(process.cwd(), process.argv[3] ?? 'artifacts/route-css')
const PARSE_SCRIPT = new URL('../../scripts/v46/parse.mjs', import.meta.url).pathname

// ─── 1. Walk — find page/component files ──────────────────────────────────────

const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', '.cache', 'out', '.git', 'public'])
const SRC_EXTS  = new Set(['.tsx', '.jsx', '.ts', '.js', '.vue', '.svelte'])

function walkFiles(dir, acc = []) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return acc }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walkFiles(full, acc)
    else if (SRC_EXTS.has(path.extname(e.name))) acc.push(full)
  }
  return acc
}

// ─── 2. Classify file → route ─────────────────────────────────────────────────

function fileToRoute(filepath) {
  const rel = filepath.replace(/\\/g, '/')

  // App Router page
  const appPage = rel.match(/\/app\/(.+?)\/page\.[tj]sx?$/)
  if (appPage) return '/' + appPage[1]
  if (rel.match(/\/app\/page\.[tj]sx?$/)) return '/'

  // Layout / loading / error → global
  if (/\/(?:layout|loading|error|not-found)\.[tj]sx?$/.test(rel)) return '__global'

  // Pages Router
  const pagesMatch = rel.match(/\/pages\/(.+?)\.[tj]sx?$/)
  if (pagesMatch) {
    const r = pagesMatch[1].replace(/\/index$/, '').replace(/^index$/, '')
    return '/' + r
  }

  // Shared components/ui → global
  if (/\/(?:components|ui|shared|lib|utils)\//.test(rel)) return '__global'

  return '__global'
}

// ─── 3. Generate CSS — try @tailwindcss/postcss first, fallback to atomic map ──

const useFullTailwind = process.argv.includes('--full') || process.env.TW_SPLIT_FULL === '1'
const backup = process.argv.includes('--backup')

async function generateCssViaPostcss(classes, cwd) {
  // Try @tailwindcss/postcss for full Tailwind CSS generation
  const postcss = await import('postcss').catch(() => null)
  const twpostcss = await import('@tailwindcss/postcss').catch(() => null)
  if (!postcss || !twpostcss) return null

  const content = classes.map(c => `<div class="${c}">`).join('\n')
  const inputCss = `@import "tailwindcss";\n/* content: ${content} */`

  try {
    const result = await postcss.default([twpostcss.default()]).process(inputCss, {
      from: path.join(cwd, 'virtual.css'),
    })
    // Filter to only keep rules for our classes
    const classSet = new Set(classes.map(c => c.replace(/[:/[\].!%]/g, '\\$&')))
    const lines = result.css.split('\n')
    const kept = []
    let inBlock = false, depth = 0, keep = false
    for (const line of lines) {
      if (!inBlock) {
        const isOurs = classes.some(cls => {
          const esc = cls.replace(/[:/[\].!%]/g, '\\$&')
          return line.includes(`.${esc}`) || line.includes(`.${cls}`)
        })
        const isBase = line.includes('@layer base') || line.includes(':root') || line.includes('*, *:')
        keep = isOurs || isBase
        if (keep) { inBlock = true; depth = 0 }
      }
      if (inBlock) {
        if (keep) kept.push(line)
        if (line.includes('{')) depth++
        if (line.includes('}')) { depth--; if (depth <= 0) { inBlock = false; keep = false } }
      }
    }
    return kept.join('\n') || result.css
  } catch { return null }
}



const CSS_MAP = {
  // Layout
  flex: 'display:flex', 'inline-flex': 'display:inline-flex', grid: 'display:grid',
  block: 'display:block', hidden: 'display:none', 'inline-block': 'display:inline-block',
  'flex-col': 'flex-direction:column', 'flex-row': 'flex-direction:row',
  'items-center': 'align-items:center', 'items-start': 'align-items:flex-start',
  'justify-center': 'justify-content:center', 'justify-between': 'justify-content:space-between',
  'gap-1': 'gap:.25rem', 'gap-2': 'gap:.5rem', 'gap-3': 'gap:.75rem',
  'gap-4': 'gap:1rem', 'gap-6': 'gap:1.5rem', 'gap-8': 'gap:2rem',
  relative: 'position:relative', absolute: 'position:absolute', fixed: 'position:fixed',
  sticky: 'position:sticky', 'w-full': 'width:100%', 'h-full': 'height:100%',
  'w-auto': 'width:auto', 'min-w-0': 'min-width:0', 'max-w-full': 'max-width:100%',
  // Spacing
  'p-0': 'padding:0', 'p-1': 'padding:.25rem', 'p-2': 'padding:.5rem',
  'p-3': 'padding:.75rem', 'p-4': 'padding:1rem', 'p-6': 'padding:1.5rem',
  'p-8': 'padding:2rem', 'px-2': 'padding-left:.5rem;padding-right:.5rem',
  'px-3': 'padding-left:.75rem;padding-right:.75rem',
  'px-4': 'padding-left:1rem;padding-right:1rem',
  'px-6': 'padding-left:1.5rem;padding-right:1.5rem',
  'py-1': 'padding-top:.25rem;padding-bottom:.25rem',
  'py-2': 'padding-top:.5rem;padding-bottom:.5rem',
  'py-3': 'padding-top:.75rem;padding-bottom:.75rem',
  'py-4': 'padding-top:1rem;padding-bottom:1rem',
  'm-0': 'margin:0', 'm-auto': 'margin:auto',
  'mx-auto': 'margin-left:auto;margin-right:auto',
  'mt-1': 'margin-top:.25rem', 'mt-2': 'margin-top:.5rem',
  'mt-4': 'margin-top:1rem', 'mt-8': 'margin-top:2rem',
  'mb-2': 'margin-bottom:.5rem', 'mb-4': 'margin-bottom:1rem',
  // Typography
  'text-xs': 'font-size:.75rem;line-height:1rem',
  'text-sm': 'font-size:.875rem;line-height:1.25rem',
  'text-base': 'font-size:1rem;line-height:1.5rem',
  'text-lg': 'font-size:1.125rem;line-height:1.75rem',
  'text-xl': 'font-size:1.25rem;line-height:1.75rem',
  'text-2xl': 'font-size:1.5rem;line-height:2rem',
  'text-3xl': 'font-size:1.875rem;line-height:2.25rem',
  'font-normal': 'font-weight:400', 'font-medium': 'font-weight:500',
  'font-semibold': 'font-weight:600', 'font-bold': 'font-weight:700',
  'text-left': 'text-align:left', 'text-center': 'text-align:center',
  'text-right': 'text-align:right', truncate: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap',
  // Colors (common)
  'text-white': 'color:rgb(255 255 255)', 'text-black': 'color:rgb(0 0 0)',
  'text-gray-500': 'color:rgb(107 114 128)', 'text-gray-700': 'color:rgb(55 65 81)',
  'text-gray-900': 'color:rgb(17 24 39)', 'text-blue-500': 'color:rgb(59 130 246)',
  'text-blue-600': 'color:rgb(37 99 235)', 'text-red-500': 'color:rgb(239 68 68)',
  'text-green-500': 'color:rgb(34 197 94)',
  'bg-white': 'background-color:rgb(255 255 255)', 'bg-black': 'background-color:rgb(0 0 0)',
  'bg-gray-50': 'background-color:rgb(249 250 251)',
  'bg-gray-100': 'background-color:rgb(243 244 246)',
  'bg-blue-500': 'background-color:rgb(59 130 246)',
  'bg-blue-600': 'background-color:rgb(37 99 235)',
  'bg-red-500': 'background-color:rgb(239 68 68)',
  // Borders & effects
  'border': 'border-width:1px;border-style:solid',
  'border-0': 'border-width:0',
  'border-gray-200': 'border-color:rgb(229 231 235)',
  'rounded': 'border-radius:.25rem', 'rounded-sm': 'border-radius:.125rem',
  'rounded-md': 'border-radius:.375rem', 'rounded-lg': 'border-radius:.5rem',
  'rounded-xl': 'border-radius:.75rem', 'rounded-full': 'border-radius:9999px',
  'shadow': 'box-shadow:0 1px 3px 0 rgb(0 0 0/.1),0 1px 2px -1px rgb(0 0 0/.1)',
  'shadow-sm': 'box-shadow:0 1px 2px 0 rgb(0 0 0/.05)',
  'shadow-md': 'box-shadow:0 4px 6px -1px rgb(0 0 0/.1)',
  'shadow-lg': 'box-shadow:0 10px 15px -3px rgb(0 0 0/.1)',
  'opacity-0': 'opacity:0', 'opacity-50': 'opacity:.5', 'opacity-100': 'opacity:1',
  // Transitions
  'transition': 'transition-property:color,background-color,border-color,opacity,box-shadow,transform;transition-duration:150ms',
  'transition-all': 'transition-property:all;transition-duration:150ms',
  'duration-150': 'transition-duration:150ms', 'duration-200': 'transition-duration:200ms',
  'duration-300': 'transition-duration:300ms',
  // Overflow & misc
  'overflow-hidden': 'overflow:hidden', 'overflow-auto': 'overflow:auto',
  'overflow-x-auto': 'overflow-x:auto',
  'cursor-pointer': 'cursor:pointer', 'cursor-not-allowed': 'cursor:not-allowed',
  'select-none': 'user-select:none',
  'pointer-events-none': 'pointer-events:none',
  'sr-only': 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0',
  'focus\\:outline-none': '&:focus{outline:none}',
  'focus\\:ring-2': '&:focus{box-shadow:0 0 0 2px rgb(59 130 246)}',
}

function generateCss(classes) {
  const header = `/* tailwind-styled-v4 — generated ${new Date().toISOString()} */\n`
  const rules = []

  for (const cls of classes) {
    // Strip variant prefixes (hover:, dark:, md:, etc.)
    const base = cls.replace(/^(?:[a-z]+:)+/, '')
    const decl = CSS_MAP[base] ?? CSS_MAP[cls]
    if (decl) {
      const selector = `.${cls.replace(/[:/[\].!%]/g, '\\$&')}`
      rules.push(`${selector}{${decl}}`)
    }
    // Unknown classes: not in atomic CSS map — tw shake can remove from full Tailwind output
  }

  return header + rules.join('\n') + '\n'
}

// ─── 3b. Backup (--backup flag) ──────────────────────────────────────────────
if (typeof backup !== 'undefined' && backup && fs.existsSync(outDir)) {
  const backupDir = `${outDir}.backup-${Date.now()}`
  fs.cpSync(outDir, backupDir, { recursive: true })
  console.error(`[tw split] Backup: ${outDir} → ${backupDir}`)
}

// ─── 4. Main pipeline ─────────────────────────────────────────────────────────

const allFiles = walkFiles(root)
console.error(`[tw split] Scanning ${allFiles.length} files in ${root}`)

// Parse each file
const routeClasses = new Map() // route → Set<string>
routeClasses.set('__global', new Set())

for (const file of allFiles) {
  const r = spawnSync(process.execPath, [PARSE_SCRIPT, file], { encoding: 'utf8', timeout: 10_000 })
  if (r.status !== 0) continue

  let parsed
  try { parsed = JSON.parse(r.stdout) } catch { continue }
  if (!parsed.classes?.length) continue

  const route = fileToRoute(file)
  if (!routeClasses.has(route)) routeClasses.set(route, new Set())
  parsed.classes.forEach(c => routeClasses.get(route).add(c))
}

// Write CSS chunks
fs.mkdirSync(outDir, { recursive: true })
const manifest = {}
let totalClasses = 0

for (const [route, classes] of routeClasses.entries()) {
  if (classes.size === 0) continue

  const filename = route === '__global' ? '_global.css'
    : route === '/' ? 'index.css'
    : route.replace(/^\//, '').replace(/\//g, '_') + '.css'

  const outFile = path.join(outDir, filename)
  let css = null
  if (useFullTailwind) {
    css = await generateCssViaPostcss(Array.from(classes), process.cwd())
    if (!css) process.stderr.write('[tw split] @tailwindcss/postcss not available — using atomic fallback\n')
  }
  if (!css) css = generateCss(classes)
  fs.writeFileSync(outFile, css)

  manifest[route] = path.relative(process.cwd(), outFile)
  totalClasses += classes.size
}

// Write manifest
const manifestPath = path.join(outDir, 'css-manifest.json')
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

const routeCount = Object.keys(manifest).length
const totalSize  = Object.values(manifest).reduce((n, f) => {
  try { return n + fs.statSync(path.resolve(process.cwd(), f)).size } catch { return n }
}, 0)

const mode = useFullTailwind ? 'tailwindcss-postcss' : 'atomic-fallback'
console.log(JSON.stringify({
  root, outDir, mode,
  filesScanned: allFiles.length,
  routesGenerated: routeCount,
  totalClasses,
  totalSizeBytes: totalSize,
  averageBytesPerRoute: routeCount ? Math.round(totalSize / routeCount) : 0,
  manifest,
}, null, 2))
