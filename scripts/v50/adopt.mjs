#!/usr/bin/env node
/**
 * tw adopt <feature> [project] — Incremental feature adoption (v5.0)
 *
 * Membantu adopsi fitur baru tailwind-styled secara bertahap.
 * Menganalisis proyek dan memberikan laporan compatibility + migration steps.
 *
 * Features yang bisa diadopsi:
 *   route-css       → CSS code splitting per route
 *   atomic-css      → Atomic CSS mode
 *   static-variants → Pre-compile semua variant combinations
 *   oxc-parser      → Oxc-native parsing pipeline
 *   vue-adapter     → Migrasi dari React-only ke Vue support
 *   svelte-adapter  → Tambah Svelte support
 *
 * Usage:
 *   tw adopt route-css
 *   tw adopt oxc-parser --project=./my-app
 *   tw adopt static-variants --dry-run
 */

import fs from 'node:fs'
import path from 'node:path'

const feature = process.argv[2]
const projectArg = process.argv.find(a => a.startsWith('--project='))
const isDryRun   = process.argv.includes('--dry-run')
const isVerbose  = process.argv.includes('--verbose')
const allProjects = process.argv.includes('--all')

// ─── Sprint 8: Monorepo detection ─────────────────────────────────────────────

function detectMonorepo(dir) {
  const rootPkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return null } })()
  if (!rootPkg) return null

  // pnpm workspace
  if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
    const yaml = fs.readFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'utf8')
    const pkgs = (yaml.match(/- ['"]?([^'"\n]+)['"]?/g) ?? [])
      .map(l => l.replace(/^- ['"]?|['"]?$/g, '').trim())
    return { type: 'pnpm', packages: pkgs, rootPkg }
  }
  // npm/yarn workspaces in package.json
  if (Array.isArray(rootPkg.workspaces)) {
    const ws = typeof rootPkg.workspaces[0] === 'string'
      ? rootPkg.workspaces
      : rootPkg.workspaces.packages ?? []
    return { type: rootPkg.packageManager?.startsWith('yarn') ? 'yarn' : 'npm', packages: ws, rootPkg }
  }
  // Nx
  if (fs.existsSync(path.join(dir, 'nx.json'))) {
    return { type: 'nx', packages: ['packages/*', 'apps/*', 'libs/*'], rootPkg }
  }
  // Turborepo
  if (fs.existsSync(path.join(dir, 'turbo.json'))) {
    const ws = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : ['packages/*', 'apps/*']
    return { type: 'turbo', packages: ws, rootPkg }
  }
  return null
}

function resolveWorkspacePackages(dir, patterns) {
  const pkgDirs = []
  for (const pattern of patterns) {
    // Handle glob patterns like packages/* or apps/**
    const parts = pattern.replace(/\/\*\*?$/, '').split('/')
    const base = path.resolve(dir, ...parts)
    if (!fs.existsSync(base)) continue
    const entries = fs.readdirSync(base, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const pkgDir = path.join(base, e.name)
      if (fs.existsSync(path.join(pkgDir, 'package.json'))) {
        pkgDirs.push(pkgDir)
      }
    }
  }
  return pkgDirs
}

// Resolve project directory(ies)
const cwd = process.cwd()
const monorepo = detectMonorepo(cwd)
let projectDirs = []

if (projectArg) {
  // Explicit --project flag
  projectDirs = [path.resolve(projectArg.split('=')[1])]
} else if (allProjects && monorepo) {
  // --all: run on all workspace packages
  projectDirs = resolveWorkspacePackages(cwd, monorepo.packages)
  if (projectDirs.length === 0) projectDirs = [cwd]
} else if (monorepo) {
  // Auto-detect: if CWD is monorepo root, use root; otherwise use CWD
  projectDirs = [cwd]
  console.error(`[tw adopt] Monorepo detected (${monorepo.type}): ${monorepo.packages.join(', ')}`)
  console.error(`[tw adopt] Analyzing root. Use --all to analyze all packages, or --project=<dir> for specific package.`)
} else {
  projectDirs = [cwd]
}

// For backward compat: single projectDir
const projectDir = projectDirs[0]

if (!feature) {
  console.log(`Usage: tw adopt <feature> [--project=.] [--all] [--dry-run] [--verbose]

  --all         Scan all workspace packages (monorepo mode)
  --project=.   Specify project directory (default: cwd)

Available features:
  route-css        CSS code splitting per route (v4.9)
  atomic-css       Atomic CSS mode — single-class-per-property output
  static-variants  Pre-compile variant combinations at build time
  oxc-parser       Enable Oxc-native parsing for 10x faster builds
  vue-adapter      Add Vue 3 component support
  svelte-adapter   Add Svelte 4/5 component support
  lsp              Enable LSP server for IDE integration
  metrics          Enable real-time build metrics`)
  process.exit(0)
}

// ─── Multi-project mode (monorepo --all) ─────────────────────────────────────
// If --all was passed, run adopt for each workspace package
if (allProjects && projectDirs.length > 1) {
  const results = []
  for (const dir of projectDirs) {
    try {
      const pkgName = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name } catch { return path.basename(dir) } })()
      // Quick scan: check if tailwind-styled is installed
      const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { return {} } })()
      const hasTws = !!(pkg.dependencies?.['tailwind-styled-v4'] || pkg.devDependencies?.['tailwind-styled-v4'])
      results.push({ package: pkgName, dir, hasTailwindStyled: hasTws })
    } catch (e) {
      results.push({ package: path.basename(dir), dir, error: e.message })
    }
  }
  console.log(JSON.stringify({
    monorepoPackages: projectDirs.length,
    feature,
    results,
    tip: `Run 'tw adopt ${feature} --project=<dir>' for detailed analysis of a specific package`,
  }, null, 2))
  process.exit(0)
}

// ─── Project analysis ─────────────────────────────────────────────────────────

function detectFramework(dir) {
  const pkg = safeReadJson(path.join(dir, 'package.json')) ?? {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }

  if (deps.next) return 'next'
  if (deps.vue) return 'vue'
  if (deps.svelte) return 'svelte'
  if (deps.react) return 'react'
  if (deps.vite) return 'vite'
  return 'unknown'
}

function detectBundler(dir) {
  if (fs.existsSync(path.join(dir, 'vite.config.ts')) || fs.existsSync(path.join(dir, 'vite.config.js'))) return 'vite'
  if (fs.existsSync(path.join(dir, 'next.config.ts')) || fs.existsSync(path.join(dir, 'next.config.js'))) return 'next'
  if (fs.existsSync(path.join(dir, 'rspack.config.mjs'))) return 'rspack'
  if (fs.existsSync(path.join(dir, 'webpack.config.js'))) return 'webpack'
  return 'unknown'
}

function countFiles(dir, ext) {
  let count = 0
  try {
    function walk(d, depth = 0) {
      if (depth > 6) return
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules','.next','dist','.git'].includes(e.name)) continue
        const full = path.join(d, e.name)
        if (e.isDirectory()) walk(full, depth + 1)
        else if (e.name.endsWith(ext)) count++
      }
    }
    walk(dir)
  } catch {}
  return count
}

function safeReadJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null }
}

function hasOxcParser(dir) {
  const pkg = safeReadJson(path.join(dir, 'package.json')) ?? {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  return !!deps['oxc-parser']
}

function hasTailwindStyled(dir) {
  const pkg = safeReadJson(path.join(dir, 'package.json')) ?? {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  return !!(deps['tailwind-styled-v4'] || deps['@tailwind-styled/core'])
}

// ─── Feature compatibility checks ────────────────────────────────────────────

const FEATURE_CHECKS = {
  'route-css': (dir) => {
    const fw = detectFramework(dir)
    const bundler = detectBundler(dir)
    const compatible = ['next', 'vite'].includes(fw) || ['next', 'vite'].includes(bundler)
    const txFiles = countFiles(dir, '.tsx') + countFiles(dir, '.jsx')
    return {
      compatible,
      score: compatible ? 0.9 : 0.4,
      issues: compatible ? [] : [`Framework '${fw}' may need manual configuration`],
      automatedMigrations: compatible ? ['route-css-flag-enabled'] : [],
      manualSteps: [
        compatible
          ? `Add routeCss: true to your ${bundler === 'next' ? 'withTailwindStyled()' : 'vitePlugin()'} config`
          : 'Manual bundler integration required',
        'Run: tw split . artifacts/route-css',
        `Estimated CSS reduction: ~60-80% per route (${txFiles} source files found)`,
      ],
    }
  },

  'oxc-parser': (dir) => {
    const alreadyHas = hasOxcParser(dir)
    const txFiles = countFiles(dir, '.tsx') + countFiles(dir, '.ts')
    return {
      compatible: true,
      score: alreadyHas ? 1.0 : 0.95,
      issues: alreadyHas ? ['oxc-parser already installed'] : [],
      automatedMigrations: alreadyHas ? [] : ['install-oxc-parser'],
      manualSteps: alreadyHas
        ? ['oxc-parser is already available — no action needed']
        : [
            'Run: npm install oxc-parser',
            `Expected speedup: ~10x for ${txFiles} TypeScript/TSX files`,
            'tw parse will automatically detect and use oxc-parser',
          ],
    }
  },

  'vue-adapter': (dir) => {
    const fw = detectFramework(dir)
    const isVue = fw === 'vue'
    const vueFiles = countFiles(dir, '.vue')
    return {
      compatible: isVue || vueFiles > 0,
      score: isVue ? 0.95 : vueFiles > 0 ? 0.8 : 0.3,
      issues: !isVue && vueFiles === 0 ? ['Vue not detected in this project'] : [],
      automatedMigrations: ['install-vue-adapter'],
      manualSteps: [
        'Run: npm install @tailwind-styled/vue',
        `Replace styled-components patterns with tw() in ${vueFiles} .vue files`,
        'Use cv() for class variant logic in <script setup>',
        "Import TailwindStyledPlugin in main.ts: app.use(TailwindStyledPlugin)",
      ],
    }
  },

  'svelte-adapter': (dir) => {
    const fw = detectFramework(dir)
    const svelteFiles = countFiles(dir, '.svelte')
    return {
      compatible: fw === 'svelte' || svelteFiles > 0,
      score: fw === 'svelte' ? 0.95 : 0.7,
      issues: fw !== 'svelte' && svelteFiles === 0 ? ['Svelte not detected in this project'] : [],
      automatedMigrations: ['install-svelte-adapter'],
      manualSteps: [
        'Run: npm install @tailwind-styled/svelte',
        `Use cv() for variant logic in ${svelteFiles} .svelte files`,
        'Use use:styled action for dynamic class application',
        'Svelte 5 runes: use createVariants() with $derived pattern',
      ],
    }
  },

  'static-variants': (dir) => {
    const fw = detectFramework(dir)
    const txFiles = countFiles(dir, '.tsx') + countFiles(dir, '.jsx')
    return {
      compatible: true,
      score: 0.9,
      issues: txFiles === 0 ? ['No TSX/JSX files found — static variants most useful for React/Vue components'] : [],
      automatedMigrations: ['static-variants-flag-enabled'],
      manualSteps: [
        'Add staticVariants: true to withTailwindStyled()',
        'Run: tw optimize . --partial-eval to pre-compute variant combinations',
        `Estimated runtime reduction: ~30-50% for ${txFiles} component files`,
      ],
    }
  },

  'lsp': (_dir) => ({
    compatible: true, score: 0.85,
    issues: [],
    automatedMigrations: ['vscode-extension-config'],
    manualSteps: [
      'Install vscode-languageserver: npm install vscode-languageserver vscode-languageserver-textdocument',
      'Add to .vscode/settings.json: { "tailwindStyled.lsp.enable": true }',
      'Run: tw lsp in a terminal (or configure as VS Code task)',
      'Features: hover info, class autocomplete, unknown class diagnostics',
    ],
  }),

  'metrics': (_dir) => ({
    compatible: true, score: 1.0,
    issues: [],
    automatedMigrations: ['metrics-writer-enabled'],
    manualSteps: [
      'Run: tw metrics 3030 to start the metrics server',
      'Import metricsWriter in engine: writeMetrics({ buildMs, classCount })',
      'Prometheus scrape endpoint: http://localhost:3030/metrics',
      'JSON endpoint: http://localhost:3030/metrics/json',
    ],
  }),
}

// ─── Run check ────────────────────────────────────────────────────────────────

const checkFn = FEATURE_CHECKS[feature]
if (!checkFn) {
  console.error(`Unknown feature: ${feature}`)
  console.error(`Available: ${Object.keys(FEATURE_CHECKS).join(', ')}`)
  process.exit(1)
}

const framework = detectFramework(projectDir)
const bundler = detectBundler(projectDir)
const isTsProject = hasTailwindStyled(projectDir)
const analysis = checkFn(projectDir)

const result = {
  feature,
  project: projectDir,
  dryRun: isDryRun,
  projectInfo: { framework, bundler, tailwindStyled: isTsProject },
  compatible: analysis.compatible,
  compatibilityScore: analysis.score,
  issues: analysis.issues,
  automatedMigrations: analysis.automatedMigrations,
  manualSteps: analysis.manualSteps,
  recommendation: analysis.compatible
    ? `Ready to adopt '${feature}'. Follow the manual steps below.`
    : `'${feature}' may require additional setup for your project configuration.`,
}

if (isDryRun) {
  console.log('[tw adopt] DRY RUN — no changes made')
}

console.log(JSON.stringify(result, null, 2))
