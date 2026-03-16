#!/usr/bin/env node
/**
 * tw minify <file> [options] — Full minification pipeline (Sprint 7)
 *
 * Strategy (3-tier):
 *   1. oxc-minify  — Rust-based, fastest, full dead code elimination + mangling
 *   2. esbuild     — JS-based, good compression, tree-shaking
 *   3. fallback    — whitespace + comment removal (always works)
 *
 * Options:
 *   --mangle           Enable identifier mangling (oxc only)
 *   --dead-code        Enable dead code elimination
 *   --comments=false   Remove all comments
 *   --target=es2020    Output target
 *   --json             Output JSON report instead of minified code
 *   --write            Write minified output back to file (or --out=file)
 *   --out=<file>       Write minified output to file
 */
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'

const file        = process.argv[2]
const mangle      = process.argv.includes('--mangle')
const deadCode    = process.argv.includes('--dead-code')
const removeComments = !process.argv.includes('--comments=false') ? false : true
const target      = process.argv.find(a => a.startsWith('--target='))?.split('=')[1] ?? 'es2020'
const jsonOutput  = process.argv.includes('--json')
const write       = process.argv.includes('--write')
const outArg      = process.argv.find(a => a.startsWith('--out='))?.split('=')[1]

if (!file) {
  console.error('Usage: tw minify <file> [--mangle] [--dead-code] [--json] [--write] [--out=file]')
  process.exit(1)
}

const abs    = path.resolve(process.cwd(), file)
const source = fs.readFileSync(abs, 'utf8')
let code = source
let mode = 'fallback'
const t0 = performance.now()

// ─── Tier 1: oxc-minify ───────────────────────────────────────────────────────
let oxcError = null
try {
  const mod = await import('oxc-minify')
  if (typeof mod.minify === 'function') {
    const result = await mod.minify(source, {
      mangle,
      compress: {
        dead_code: deadCode,
        drop_console: false,
        drop_debugger: true,
        passes: 2,
      },
      format: {
        comments: removeComments ? 'none' : 'some',
      },
      targets: { [target]: true },
    })
    if (result?.code) {
      code = result.code
      mode = 'oxc-minify'
    }
  }
} catch(e) { oxcError = e.message }

// ─── Tier 2: esbuild ─────────────────────────────────────────────────────────
if (mode === 'fallback') {
  try {
    const esbuild = await import('esbuild')
    const result  = await esbuild.transform(source, {
      minify: true,
      minifyIdentifiers: mangle,
      minifySyntax: deadCode,
      minifyWhitespace: true,
      target,
      format: 'esm',
    })
    if (result?.code) {
      code = result.code
      mode = 'esbuild'
    }
  } catch {}
}

// ─── Tier 3: Fallback — advanced regex-based ─────────────────────────────────
if (mode === 'fallback') {
  code = source
    // Remove block comments (not license comments)
    .replace(/\/\*(?!\*!)[^]*?\*\//g, '')
    // Remove line comments
    .replace(/\/\/[^\n]*/g, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    // Remove space around operators
    .replace(/\s*([=+\-*/<>!&|,;{}()\[\]])\s*/g, '$1')
    // Remove trailing semicolons before }
    .replace(/;}/g, '}')
    .trim()
  mode = 'fallback-regex'
}

const durationMs = Math.round(performance.now() - t0)
const ratio = ((1 - code.length / source.length) * 100).toFixed(1)

// ─── Output ───────────────────────────────────────────────────────────────────

const report = {
  file: abs,
  mode,
  original: source.length,
  minified: code.length,
  reduction: `${ratio}%`,
  durationMs,
  options: { mangle, deadCode, target },
  ...(oxcError ? { oxcError } : {}),
}

if (outArg) {
  const outPath = path.resolve(process.cwd(), outArg)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, code)
  report.outputFile = outArg
} else if (write) {
  fs.writeFileSync(abs, code)
  report.outputFile = file
}

if (jsonOutput) {
  console.log(JSON.stringify(report, null, 2))
} else if (!outArg && !write) {
  // Print minified code to stdout
  process.stdout.write(code)
  // Print report to stderr
  process.stderr.write(`[tw minify] ${mode}: ${source.length}B → ${code.length}B (${ratio}% reduction, ${durationMs}ms)\n`)
} else {
  console.log(JSON.stringify(report, null, 2))
}
