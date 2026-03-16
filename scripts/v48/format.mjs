#!/usr/bin/env node
/**
 * tw format <file> [--write] — Tailwind class formatter (v4.8)
 * Sorts className strings menggunakan Tailwind canonical order.
 * Fallback: alphabetical sort jika order tidak diketahui.
 */
import fs from 'node:fs'
import path from 'node:path'

const file  = process.argv[2]
const write = process.argv.includes('--write')
if (!file) { console.error('Usage: tw format <file> [--write]'); process.exit(1) }

const abs = path.resolve(process.cwd(), file)
if (!fs.existsSync(abs)) { console.error(`File not found: ${abs}`); process.exit(1) }

// Canonical Tailwind ordering (simplified bucket-based)
const BUCKETS = [
  // Layout
  ['flex','grid','block','inline','hidden','relative','absolute','fixed','sticky','static'],
  // Flexbox/Grid
  ['flex-row','flex-col','flex-wrap','items-','justify-','gap-','col-','row-'],
  // Sizing
  ['w-','h-','min-w','max-w','min-h','max-h'],
  // Spacing
  ['p-','px-','py-','pt-','pr-','pb-','pl-','m-','mx-','my-','mt-','mr-','mb-','ml-','space-'],
  // Typography
  ['text-','font-','leading-','tracking-','whitespace-','truncate','break-'],
  // Colors
  ['bg-','text-','border-','ring-','shadow','opacity-','from-','via-','to-'],
  // Borders
  ['border','rounded'],
  // Effects
  ['shadow','blur','backdrop','transform','transition','duration','ease','delay','animate'],
  // Interactivity
  ['cursor-','pointer-events-','select-','resize-'],
  // Variants (keep last, preserve their internal order)
]

function getBucket(cls) {
  const base = cls.replace(/^(?:[a-z]+:)+/, '')
  for (let i = 0; i < BUCKETS.length; i++) {
    if (BUCKETS[i].some(prefix => base === prefix || base.startsWith(prefix))) return i
  }
  return BUCKETS.length // unknown → end
}

function sortClasses(classStr) {
  const classes = classStr.split(/\s+/).filter(Boolean)
  return classes
    .map(c => ({ c, bucket: getBucket(c), original: c }))
    .sort((a, b) => a.bucket - b.bucket || a.c.localeCompare(b.c))
    .map(x => x.c)
    .join(' ')
}

let src = fs.readFileSync(abs, 'utf8')
let changes = 0

// Sort classes in className="..." and class="..." attributes
const formatted = src.replace(
  /class(?:Name)?\s*=\s*"([^"]+)"/g,
  (match, classes) => {
    const sorted = sortClasses(classes)
    if (sorted !== classes) { changes++; return match.replace(classes, sorted) }
    return match
  }
)
// Also trailing whitespace cleanup
.split('\n').map(l => l.replace(/\s+$/, '')).join('\n')

if (write) {
  fs.writeFileSync(abs, formatted)
  console.log(`formatted ${file} (${changes} className${changes !== 1 ? 's' : ''} sorted)`)
} else {
  console.log(formatted)
}
