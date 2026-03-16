#!/usr/bin/env node
/**
 * tw shake <css-file> [--classes-from <source-dir>]
 *
 * Real tree shaking untuk CSS — hapus rule yang selector-nya tidak dipakai
 * di source code. Jauh lebih baik dari sentinel-based approach sebelumnya.
 *
 * Strategy:
 *   1. Scan source dir untuk extract semua class yang dipakai (via regex cepat)
 *   2. Parse CSS menjadi rule blocks
 *   3. Hapus rule yang selectornya tidak match class yang dipakai
 *   4. Output stats: berapa rule dihapus, berapa byte dihemat
 */
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const cssFile = args[0]
if (!cssFile) {
  console.error('Usage: tw shake <css-file> [--classes-from <source-dir>]')
  process.exit(1)
}

const fromIdx = args.indexOf('--classes-from')
const sourceDir = fromIdx !== -1 ? args[fromIdx + 1] : process.cwd()

const cssAbs = path.resolve(process.cwd(), cssFile)
if (!fs.existsSync(cssAbs)) {
  console.error(`CSS file not found: ${cssAbs}`)
  process.exit(1)
}

// ─── Step 1: Extract semua class dari source ────────────────────────────────
function extractClassesFromSource(dir) {
  const classes = new Set()
  const exts = ['.ts', '.tsx', '.js', '.jsx', '.vue', '.svelte', '.html', '.mdx']

  function scanDir(d) {
    if (!fs.existsSync(d)) return
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.next', 'dist', '.cache', 'out'].includes(entry.name)) continue
      const full = path.join(d, entry.name)
      if (entry.isDirectory()) scanDir(full)
      else if (exts.includes(path.extname(entry.name))) {
        const src = fs.readFileSync(full, 'utf8')
        // class="..." / className="..."
        const re1 = /class(?:Name)?\s*=\s*["'`]([^"'`]+)["'`]/g
        let m
        while ((m = re1.exec(src)) !== null) m[1].split(/\s+/).filter(Boolean).forEach(c => classes.add(c))
        // clsx/cn/twMerge('...')
        const re2 = /(?:clsx|cn|twMerge|cx)\(['"`]([^'"`,)]+)['"`]/g
        while ((m = re2.exec(src)) !== null) m[1].split(/\s+/).filter(Boolean).forEach(c => classes.add(c))
      }
    }
  }

  scanDir(dir)
  return classes
}

// ─── Step 2: Parse CSS menjadi rule blocks ──────────────────────────────────
function parseCssRules(css) {
  const rules = []
  let i = 0
  const len = css.length

  while (i < len) {
    // Skip whitespace
    while (i < len && /\s/.test(css[i])) i++
    if (i >= len) break

    // Comments /* ... */
    if (css[i] === '/' && css[i+1] === '*') {
      const end = css.indexOf('*/', i + 2)
      if (end === -1) break
      rules.push({ type: 'comment', raw: css.slice(i, end + 2) })
      i = end + 2
      continue
    }

    // @layer, @media, @keyframes, etc — keep as-is
    if (css[i] === '@') {
      let depth = 0, j = i
      while (j < len) {
        if (css[j] === '{') depth++
        else if (css[j] === '}') { depth--; if (depth <= 0) { j++; break } }
        else if (css[j] === ';' && depth === 0) { j++; break }
        j++
      }
      rules.push({ type: 'at-rule', raw: css.slice(i, j) })
      i = j
      continue
    }

    // Normal rule: selector { declarations }
    const selectorStart = i
    let braceIdx = css.indexOf('{', i)
    if (braceIdx === -1) break
    const selector = css.slice(selectorStart, braceIdx).trim()

    let depth = 0, j = braceIdx
    while (j < len) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') { depth--; if (depth <= 0) { j++; break } }
      j++
    }

    rules.push({ type: 'rule', selector, raw: css.slice(selectorStart, j) })
    i = j
  }

  return rules
}

// ─── Step 3: Filter rules ───────────────────────────────────────────────────
function selectorUsesClass(selector, usedClasses) {
  // Extract class names dari selector: .bg-blue-500, .hover\:bg-blue-500, dll
  const classRe = /\.([a-zA-Z0-9_-]+(?:\\:[a-zA-Z0-9_-]+)*(?:\\\/[a-zA-Z0-9_-]+)?)/g
  let m
  while ((m = classRe.exec(selector)) !== null) {
    // Unescape backslashes: hover\:bg-blue-500 → hover:bg-blue-500
    const className = m[1].replace(/\\/g, '')
    if (usedClasses.has(className)) return true
  }
  return false
}

// ─── Main ───────────────────────────────────────────────────────────────────
const css = fs.readFileSync(cssAbs, 'utf8')
const originalSize = Buffer.byteLength(css, 'utf8')

console.error(`[tw shake] Scanning source classes from: ${sourceDir}`)
const usedClasses = extractClassesFromSource(sourceDir)
console.error(`[tw shake] Found ${usedClasses.size} unique classes in source`)

const rules = parseCssRules(css)
let keptRules = 0, removedRules = 0
const outputParts = []

for (const rule of rules) {
  if (rule.type !== 'rule') {
    // Keep comments and at-rules
    outputParts.push(rule.raw)
    continue
  }

  if (selectorUsesClass(rule.selector, usedClasses)) {
    outputParts.push(rule.raw)
    keptRules++
  } else {
    removedRules++
  }
}

const output = outputParts.join('\n')
const finalSize = Buffer.byteLength(output, 'utf8')

fs.writeFileSync(cssAbs, output)

console.log(JSON.stringify({
  cssFile: cssAbs,
  sourceDir,
  usedClassCount: usedClasses.size,
  originalRules: keptRules + removedRules,
  keptRules,
  removedRules,
  originalBytes: originalSize,
  finalBytes: finalSize,
  savedBytes: originalSize - finalSize,
  savedPercent: ((1 - finalSize / originalSize) * 100).toFixed(1) + '%',
}, null, 2))
