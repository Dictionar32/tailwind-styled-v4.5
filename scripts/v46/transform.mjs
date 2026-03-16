#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const file = process.argv[2]
const out = process.argv[3]
if (!file) {
  console.error('Usage: node scripts/v46/transform.mjs <file> [outFile]')
  process.exit(1)
}

const abs = path.resolve(process.cwd(), file)
const ext = path.extname(abs).toLowerCase()
let code = fs.readFileSync(abs, 'utf8')
let transformed = code
let mode = 'identity'

// Sprint 9: .mdx support — strip markdown prose, keep JSX/imports for transform
if (ext === '.mdx') {
  const NL = '\n'
  const lines = code.split(NL)
  const jsxLines = []
  let inCode = false
  for (const l of lines) {
    if (l.startsWith('```')) { inCode = !inCode; continue }
    if (inCode) continue
    if (/^import |^export |^const |^function |className=|class=/.test(l)) jsxLines.push(l)
  }
  code = jsxLines.join(NL)
  transformed = code
  mode = 'mdx-extracted'
}

try {
  const mod = await import('oxc-transform')
  if (typeof mod.transform === 'function') {
    mode = 'oxc-transform'
    const result = mod.transform(file, code, { typescript: file.endsWith('.ts') || file.endsWith('.tsx') })
    transformed = result?.code || code
  }
} catch {}

if (out) {
  fs.writeFileSync(path.resolve(process.cwd(), out), transformed)
  console.log(`wrote ${out} (${mode})`)
} else {
  console.log(transformed)
}
