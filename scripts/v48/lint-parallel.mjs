#!/usr/bin/env node
/**
 * tw lint [dir] [workers] — Parallel Tailwind class linting (v4.8, Sprint 8)
 *
 * Mendeteksi: deprecated, duplicate, custom user-defined rules.
 *
 * Custom rules via .tw-lint.json or --rules=path/to/rules.json:
 *   {
 *     "rules": [
 *       { "id": "no-bg-red", "pattern": "^bg-red-", "message": "Use brand colors instead", "severity": "error" },
 *       { "id": "prefer-gap", "pattern": "^space-[xy]-", "message": "Use gap-* instead of space-*", "severity": "warning" }
 *     ]
 *   }
 *
 * Options:
 *   --format=json|sarif     Output format (default: json)
 *   --fix                   Auto-remove duplicate classes
 *   --no-exit-0             Exit 0 even when issues found (CI-safe mode)
 *   --rules=path            Custom rules JSON file
 *   --rule="pattern:msg"    Inline custom rule (can repeat)
 *   --severity=error|warn   Min severity to exit non-zero (default: error)
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'

// ─── Custom rule loading (Sprint 8) ──────────────────────────────────────────

function loadTailwindConfigClasses(cwd) {
  // Load custom utilities/components from tailwind.config.js/ts
  // Returns a Set of known class patterns from plugins
  const knownCustom = new Set()
  const candidates = [
    'tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.mjs',
    'tailwind.config.cjs',
  ]
  for (const name of candidates) {
    const full = path.join(cwd, name)
    if (!fs.existsSync(full)) continue
    try {
      const src = fs.readFileSync(full, 'utf8')
      // Extract theme keys as known class prefixes (static analysis, no eval)
      // Match: extend: { <key>: { ... } }
      const themeRe = /extend\s*:\s*\{[^}]*?(\w+)\s*:/g
      let m
      while ((m = themeRe.exec(src)) !== null) {
        const key = m[1]
        // Register as known prefixes (e.g., 'animation' → 'animate-*' classes)
        knownCustom.add(key.toLowerCase())
      }
      // Match plugin: addUtilities({ '.my-class': ... }) style
      const utilRe = /addUtilities\s*\(\s*\{[^}]*?'\.([a-zA-Z0-9_-]+)'/g
      while ((m = utilRe.exec(src)) !== null) knownCustom.add(m[1])
      const compRe = /addComponents\s*\(\s*\{[^}]*?'\.([a-zA-Z0-9_-]+)'/g
      while ((m = compRe.exec(src)) !== null) knownCustom.add(m[1])
    } catch {}
    break // use first found
  }
  return knownCustom
}

function loadCustomRules(argv) {
  const rules = []

  // --rules=path/to/rules.json
  const rulesFile = argv.find(a => a.startsWith('--rules='))?.split('=').slice(1).join('=')
  if (rulesFile) {
    try {
      const loaded = JSON.parse(fs.readFileSync(path.resolve(rulesFile), 'utf8'))
      if (Array.isArray(loaded.rules)) rules.push(...loaded.rules)
    } catch (e) {
      console.error(`[tw lint] Failed to load rules file: ${e.message}`)
    }
  }

  // .tw-lint.json in cwd (auto-load)
  const autoFile = path.join(process.cwd(), '.tw-lint.json')
  if (!rulesFile && fs.existsSync(autoFile)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(autoFile, 'utf8'))
      if (Array.isArray(loaded.rules)) rules.push(...loaded.rules)
    } catch {}
  }

  // --rule="pattern:message" inline rules
  for (const arg of argv.filter(a => a.startsWith('--rule='))) {
    const val = arg.slice(7)
    const colonIdx = val.indexOf(':')
    if (colonIdx > 0) {
      rules.push({
        id: `inline-${rules.length}`,
        pattern: val.slice(0, colonIdx),
        message: val.slice(colonIdx + 1),
        severity: 'warning',
      })
    }
  }

  // Compile patterns
  return rules.map(r => ({
    ...r,
    re: new RegExp(r.pattern),
  }))
}

const DEPRECATED = new Set(['flex-grow','flex-shrink','overflow-ellipsis','decoration-slice','decoration-clone'])
const EXTS = new Set(['.ts','.tsx','.js','.jsx','.vue','.svelte'])
const CLASS_RE = /class(?:Name)?\s*=\s*["'`]([^"'`]+)["'`]/g

// ── Worker mode ────────────────────────────────────────────────────────────────
if (!isMainThread) {
  const { files, customRules = [], knownConfigClasses = [] } = workerData
  // Recompile patterns (RegExp not serializable across threads)
  const compiledRules = customRules.map(r => ({ ...r, re: new RegExp(r.pattern) }))
  const configClassSet = new Set(knownConfigClasses)
  const diagnostics = []
  for (const file of files) {
    try {
      const src = fs.readFileSync(file, 'utf8')
      const seen = new Map()
      let m
      while ((m = CLASS_RE.exec(src)) !== null) {
        const classes = m[1].split(/\s+/).filter(Boolean)
        for (const cls of classes) {
          const base = cls.replace(/^(?:[a-z]+:)+/, '')
          // Deprecated (skip if it's a known custom utility from tailwind.config)
          const isConfigClass = configClassSet.has(base) || [...configClassSet].some(k => base.startsWith(k + '-'))
          if (DEPRECATED.has(base) && !isConfigClass) {
            diagnostics.push({ file, class: cls, rule: 'deprecated', message: `'${base}' is deprecated — use Tailwind v4 equivalent` })
          }
          // Custom rules (Sprint 8)
          for (const rule of compiledRules) {
            if (rule.re.test(cls) || rule.re.test(base)) {
              diagnostics.push({ file, class: cls, rule: rule.id, message: rule.message, severity: rule.severity ?? 'warning' })
            }
          }
          // Duplicates within same className string
          seen.set(base, (seen.get(base) ?? 0) + 1)
        }
        for (const [cls, count] of seen) {
          if (count > 1) diagnostics.push({ file, class: cls, rule: 'duplicate', message: `'${cls}' appears ${count} times in one className` })
        }
        seen.clear()
      }
    } catch {}
  }
  parentPort.postMessage({ files: files.length, diagnostics })
  process.exit(0)
}

// ── Main mode ──────────────────────────────────────────────────────────────────
const rootArg    = process.argv[2] ?? '.'
const workerArg  = Number(process.argv[3] ?? 0)
const root       = path.resolve(process.cwd(), rootArg)
const workerCount = workerArg > 0 ? workerArg : Math.max(1, os.cpus().length - 1)

// Sprint 8: custom rules + exit flags
const customRules   = loadCustomRules(process.argv)
const noExit0       = process.argv.includes('--no-exit-0')
const severityFlag  = process.argv.find(a => a.startsWith('--severity='))?.split('=')[1] ?? 'error'

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules','.next','dist','.git','.cache'].includes(e.name)) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (EXTS.has(path.extname(e.name))) acc.push(full)
  }
  return acc
}

const files = walk(root)
if (files.length === 0) { console.log(JSON.stringify({ workers: workerCount, files: 0, diagnostics: [] })); process.exit(0) }

const chunkSize = Math.ceil(files.length / workerCount)
const chunks = []
for (let i = 0; i < files.length; i += chunkSize) chunks.push(files.slice(i, i + chunkSize))

const allDiagnostics = await Promise.all(
  chunks.map(chunk => new Promise((resolve) => {
    const configClasses = [...loadTailwindConfigClasses(root)]
    const w = new Worker(new URL(import.meta.url), { workerData: { files: chunk, customRules: customRules.map(r => ({ id: r.id, pattern: r.pattern, message: r.message, severity: r.severity ?? 'warning' })), knownConfigClasses: configClasses } })
    w.on('message', resolve)
    w.on('error', () => resolve({ files: chunk.length, diagnostics: [] }))
  }))
)

const diagnostics = allDiagnostics.flatMap(r => r.diagnostics)
const format = process.argv.find(a => a.startsWith('--format='))?.split('=')[1] ?? 'json'
const fixMode = process.argv.includes('--fix')

const output = {
  root, workers: chunks.length, files: files.length,
  errorCount: diagnostics.length,
  diagnostics,
  summary: { deprecated: diagnostics.filter(d => d.rule==='deprecated').length, duplicate: diagnostics.filter(d => d.rule==='duplicate').length },
  customRulesLoaded: customRules.length,
  noExit0,
  severity: severityFlag,
}

// --fix: auto-remove duplicate classes from files
if (fixMode) {
  let fixed = 0
  for (const d of diagnostics.filter(x => x.rule === 'duplicate')) {
    try {
      let src = fs.readFileSync(d.file, 'utf8')
      const deduped = src.replace(/class(?:Name)?=["']([^"']+)["']/g, (match, classes) => {
        const unique = [...new Set(classes.split(/\s+/).filter(Boolean))].join(' ')
        if (unique !== classes) { fixed++; return match.replace(classes, unique) }
        return match
      })
      fs.writeFileSync(d.file, deduped)
    } catch {}
  }
  output.autoFixed = fixed
}

// --format=sarif → SARIF 2.1 output for GitHub Code Scanning
if (format === 'sarif') {
  const sarif = {
    version: '2.1.0',
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    runs: [{
      tool: { driver: { name: 'tw-lint', version: '4.2.0', rules: [
        { id: 'deprecated', shortDescription: { text: 'Deprecated Tailwind class' } },
        { id: 'duplicate',  shortDescription: { text: 'Duplicate class in className' } },
      ]}},
      results: diagnostics.map(d => ({
        ruleId: d.rule,
        level: d.rule === 'deprecated' ? 'warning' : 'note',
        message: { text: d.message },
        locations: d.file ? [{ physicalLocation: { artifactLocation: { uri: d.file } } }] : [],
      }))
    }]
  }
  console.log(JSON.stringify(sarif, null, 2))
} else {
  console.log(JSON.stringify(output, null, 2))
}
// Sprint 8 exit logic: --no-exit-0 and --severity
const errorSeverities = new Set(['error'])
if (severityFlag === 'warning') errorSeverities.add('warning')

const exitTriggerDiagnostics = diagnostics.filter(d => {
  if (d.rule === 'deprecated' || d.rule === 'duplicate') return true
  return errorSeverities.has(d.severity ?? 'error')
})

if (exitTriggerDiagnostics.length > 0 && !fixMode && !noExit0) {
  process.exitCode = 1
}
