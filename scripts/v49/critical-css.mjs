#!/usr/bin/env node
/**
 * tw critical <html-file> <css-file> [--inline] [--out=file] — Critical CSS extraction (v4.9)
 *
 * Mengekstrak hanya CSS yang dibutuhkan untuk above-the-fold rendering.
 * Mendukung: class attribute, id selector, tag selector.
 *
 * Usage:
 *   tw critical index.html dist/output.css
 *   tw critical index.html dist/output.css --inline
 *   tw critical index.html dist/output.css --out=dist/critical.css
 */
import fs from 'node:fs'
import path from 'node:path'

const [htmlFile, cssFile] = process.argv.slice(2).filter(a => !a.startsWith('--'))
const inline  = process.argv.includes('--inline')
const outArg  = process.argv.find(a => a.startsWith('--out='))?.split('=')[1]

if (!htmlFile || !cssFile) {
  console.error('Usage: tw critical <html-file> <css-file> [--inline] [--out=file]')
  process.exit(1)
}

const html = fs.readFileSync(path.resolve(process.cwd(), htmlFile), 'utf8')
const css  = fs.readFileSync(path.resolve(process.cwd(), cssFile),  'utf8')

// Extract all selectors used in HTML
const usedClasses = new Set()
const usedIds     = new Set()
const usedTags    = new Set()

// class="..." — including multiple classes
const classRe = /class(?:Name)?\s*=\s*["']([^"']+)["']/g
let m
while ((m = classRe.exec(html)) !== null) m[1].split(/\s+/).forEach(c => usedClasses.add(c))

// id="..."
const idRe = /\bid\s*=\s*["']([^"']+)["']/g
while ((m = idRe.exec(html)) !== null) usedIds.add(m[1])

// HTML tags
const tagRe = /<([a-z][a-z0-9]*)\b/gi
while ((m = tagRe.exec(html)) !== null) usedTags.add(m[1].toLowerCase())

// Parse CSS into rules and keep only what matches
function isCritical(ruleBlock) {
  const selectorPart = ruleBlock.split('{')[0].trim()
  // Check each comma-separated selector
  for (const sel of selectorPart.split(',').map(s => s.trim())) {
    // Class selector
    const classMatch = sel.match(/\.([a-zA-Z0-9_-]+)/)
    if (classMatch && usedClasses.has(classMatch[1])) return true
    // ID selector
    const idMatch = sel.match(/#([a-zA-Z0-9_-]+)/)
    if (idMatch && usedIds.has(idMatch[1])) return true
    // Tag selector
    const tagMatch = sel.match(/^([a-z][a-z0-9]*)/)
    if (tagMatch && usedTags.has(tagMatch[1])) return true
    // Universal or :root
    if (sel === '*' || sel === ':root' || sel.startsWith('@')) return true
  }
  return false
}

// Split CSS into rule blocks — handle @media, @keyframes, etc.
const rules = []
let depth = 0, buf = ''
for (const ch of css) {
  buf += ch
  if (ch === '{') depth++
  else if (ch === '}') {
    depth--
    if (depth === 0) { rules.push(buf.trim()); buf = '' }
  }
}

const criticalRules = rules.filter(isCritical)
const criticalCss   = criticalRules.join('\n')

const result = {
  htmlFile, cssFile,
  classesDetected: usedClasses.size,
  idsDetected: usedIds.size,
  tagsDetected: usedTags.size,
  totalRules: rules.length,
  criticalRules: criticalRules.length,
  criticalBytes: criticalCss.length,
  savedPercent: rules.length ? ((1 - criticalRules.length / rules.length) * 100).toFixed(1) + '%' : '0%',
}

if (outArg) {
  const outPath = path.resolve(process.cwd(), outArg)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, criticalCss)
  result.outputFile = outArg
}

if (inline) {
  result.inline = `<style>\n${criticalCss}\n</style>`
}

console.log(JSON.stringify(result, null, 2))
