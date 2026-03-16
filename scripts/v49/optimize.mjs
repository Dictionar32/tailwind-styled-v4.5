#!/usr/bin/env node
/**
 * tw optimize <file> — Compile-time CSS optimization (v4.9)
 *
 * Teknik yang diimplementasikan:
 *   --constant-folding  : Hapus cabang kondisional yang selalu true/false
 *   --partial-eval      : Pre-compute variant combinations yang statis
 *   --dedup             : Hapus class duplikat dalam satu string
 */
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const file = args[0]
if (!file) {
  console.error('Usage: tw optimize <file> [--constant-folding] [--partial-eval] [--dedup]')
  process.exit(1)
}

const abs = path.resolve(process.cwd(), file)
if (!fs.existsSync(abs)) { console.error(`File not found: ${abs}`); process.exit(1) }

const source = fs.readFileSync(abs, 'utf8')
const constantFolding = args.includes('--constant-folding')
const partialEval = args.includes('--partial-eval')
const dedup = args.includes('--dedup')

let out = source
const changes = []

// ── Constant folding: true ? A : B → A, false ? A : B → B ─────────────────
if (constantFolding) {
  const before = out.length
  // true ? expr : expr2 → expr
  out = out.replace(/\btrue\s*\?\s*(['"`][^'"`]*['"`])\s*:\s*(['"`][^'"`]*['"`])/g, '$1')
  // false ? expr : expr2 → expr2
  out = out.replace(/\bfalse\s*\?\s*(['"`][^'"`]*['"`])\s*:\s*(['"`][^'"`]*['"`])/g, '$2')
  // !true → false
  out = out.replace(/!true\b/g, 'false')
  // !false → true
  out = out.replace(/!false\b/g, 'true')
  if (out.length !== before) changes.push(`constant-folding: ${before - out.length} chars removed`)
}

// ── Dedup class strings: "px-4 px-4 py-2" → "px-4 py-2" ──────────────────
if (dedup) {
  const before = out.length
  out = out.replace(/class(?:Name)?\s*=\s*"([^"]+)"/g, (match, classes) => {
    const unique = [...new Set(classes.split(/\s+/).filter(Boolean))].join(' ')
    return match.replace(classes, unique)
  })
  out = out.replace(/class(?:Name)?\s*=\s*'([^']+)'/g, (match, classes) => {
    const unique = [...new Set(classes.split(/\s+/).filter(Boolean))].join(' ')
    return match.replace(classes, unique)
  })
  if (out.length !== before) changes.push(`dedup: ${before - out.length} chars removed`)
}

// ── Partial eval: twMerge("a", "b") → "a b" where both are literals ───────
if (partialEval) {
  const before = out.length
  out = out.replace(/twMerge\((['"`])([^'"`]+)\1\s*,\s*(['"`])([^'"`]+)\3\)/g, (_, q, a, __, b) => {
    // Simple case: two string literals
    const merged = [...new Set([...a.split(/\s+/), ...b.split(/\s+/)].filter(Boolean))].join(' ')
    return `"${merged}"`
  })
  if (out.length !== before) changes.push(`partial-eval: twMerge literals pre-computed`)
}

const result = {
  file: abs,
  optimizations: { constantFolding, partialEval, dedup },
  changes,
  originalBytes: Buffer.byteLength(source),
  optimizedBytes: Buffer.byteLength(out),
  savedBytes: Buffer.byteLength(source) - Buffer.byteLength(out),
  savedPercent: (((Buffer.byteLength(source) - Buffer.byteLength(out)) / Math.max(1, Buffer.byteLength(source))) * 100).toFixed(2) + '%',
}

if (changes.length > 0) {
  // Write optimized file back
  fs.writeFileSync(abs, out)
}

console.log(JSON.stringify(result, null, 2))
