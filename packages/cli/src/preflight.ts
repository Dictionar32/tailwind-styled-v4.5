#!/usr/bin/env node
/**
 * tw preflight [--fix] — Environment preflight check
 *
 * Memvalidasi semua prasyarat sebelum menggunakan tailwind-styled:
 *   - Node.js version (≥18)
 *   - Tailwind config ada
 *   - Bundler plugin terpasang
 *   - tailwind-styled terinstall
 *   - Deprecated config patterns
 *
 * Usage:
 *   tw preflight            → show check results + exit 1 if any fail
 *   tw preflight --fix      → auto-fix sederhana (init config yang hilang)
 *   tw preflight --json     → output JSON untuk CI/scripting
 */

import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"

const autoFix = process.argv.includes("--fix")
const jsonMode = process.argv.includes("--json")
const cwd = process.cwd()

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readJson(filePath: string): Record<string, any> | null {
  try { return JSON.parse(fs.readFileSync(filePath, "utf8")) } catch { return null }
}

function pkgHasDep(pkg: Record<string, any>, name: string): boolean {
  return !!(pkg.dependencies?.[name] || pkg.devDependencies?.[name])
}

function nodeVersion(): { major: number; full: string } {
  const full = process.version.replace("v", "")
  const major = parseInt(full.split(".")[0], 10)
  return { major, full }
}

// ─── Checks ───────────────────────────────────────────────────────────────────

type CheckResult = {
  id: string
  label: string
  pass: boolean
  message: string
  fix?: string
  autoFixed?: boolean
}

const results: CheckResult[] = []

function check(id: string, label: string, pass: boolean, message: string, fix?: string): void {
  results.push({ id, label, pass, message, fix })
}

// 1. Node version
const node = nodeVersion()
check(
  "node-version",
  "Node.js version",
  node.major >= 18,
  node.major >= 18 ? `Node ${node.full} ✓` : `Node ${node.full} — requires ≥18. Download: https://nodejs.org`,
  node.major < 18 ? "Install Node.js 18 LTS from https://nodejs.org" : undefined
)

// 2. package.json exists
const pkg = readJson(path.join(cwd, "package.json"))
check(
  "package-json",
  "package.json exists",
  pkg !== null,
  pkg ? "Found package.json ✓" : "No package.json — run `npm init` first"
)

if (pkg) {
  // 3. tailwind-styled installed
  const hasTw = pkgHasDep(pkg, "tailwind-styled-v4") || pkgHasDep(pkg, "@tailwind-styled/core")
  check(
    "tailwind-styled",
    "tailwind-styled-v4 installed",
    hasTw,
    hasTw ? "tailwind-styled-v4 found ✓" : "Not installed — run: npm install tailwind-styled-v4",
    "npm install tailwind-styled-v4"
  )

  // 4. Bundler plugin
  const hasVite   = pkgHasDep(pkg, "@tailwind-styled/vite") || pkgHasDep(pkg, "vite")
  const hasNext   = pkgHasDep(pkg, "next")
  const hasRspack = pkgHasDep(pkg, "@tailwind-styled/rspack") || pkgHasDep(pkg, "@rspack/core")
  const hasBundler = hasVite || hasNext || hasRspack
  const bundlerName = hasNext ? "Next.js" : hasVite ? "Vite" : hasRspack ? "Rspack" : "none"
  check(
    "bundler",
    "Bundler detected",
    hasBundler,
    hasBundler ? `${bundlerName} detected ✓` : "No supported bundler (Vite/Next.js/Rspack) found",
    "Install a bundler: npm install vite @vitejs/plugin-react OR npx create-next-app"
  )

  // 5. tailwind-merge (required peer dep)
  const hasMerge = pkgHasDep(pkg, "tailwind-merge")
  check(
    "tailwind-merge",
    "tailwind-merge installed",
    hasMerge,
    hasMerge ? "tailwind-merge found ✓" : "Missing peer dep — run: npm install tailwind-merge",
    "npm install tailwind-merge"
  )
}

// 6. Tailwind CSS config
const twConfigFiles = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs"]
const hasTwConfig = twConfigFiles.some((f) => fs.existsSync(path.join(cwd, f)))
const hasCssConfig = (() => {
  // Tailwind v4 CSS-first: look for @import "tailwindcss" in CSS files
  const cssFiles = ["src/app/globals.css", "src/index.css", "src/style.css", "app/globals.css"]
  return cssFiles.some((f) => {
    try { return fs.readFileSync(path.join(cwd, f), "utf8").includes("tailwindcss") } catch { return false }
  })
})()
check(
  "tailwind-config",
  "Tailwind config present",
  hasTwConfig || hasCssConfig,
  hasTwConfig ? `${twConfigFiles.find((f) => fs.existsSync(path.join(cwd, f)))} found ✓`
    : hasCssConfig ? "@import tailwindcss found in CSS ✓"
    : "No Tailwind config found — run: tw init",
  "tw init"
)

// 7. Deprecated config patterns
const oldConfig = readJson(path.join(cwd, "tailwind.config.js")) ?? readJson(path.join(cwd, "tailwind.config.ts"))
if (oldConfig) {
  const hasOldJit   = oldConfig.mode === "jit"
  const hasOldPurge = "purge" in oldConfig
  const deprecated  = hasOldJit || hasOldPurge
  check(
    "deprecated-config",
    "No deprecated config patterns",
    !deprecated,
    deprecated
      ? `Deprecated: ${hasOldJit ? '"mode: jit"' : ""} ${hasOldPurge ? '"purge"' : ""} → use Tailwind v4 CSS-first`
      : "No deprecated patterns found ✓",
    "Run: tw migrate --dry-run to see migration steps"
  )
}

// 8. TypeScript (optional but recommended)
const hasTsConfig = fs.existsSync(path.join(cwd, "tsconfig.json"))
check(
  "typescript",
  "TypeScript configured",
  hasTsConfig,
  hasTsConfig ? "tsconfig.json found ✓" : "No tsconfig.json (optional — recommended for best DX)",
  undefined // not a failure
)

// ─── Auto-fix ─────────────────────────────────────────────────────────────────

if (autoFix) {
  for (const result of results) {
    if (result.pass) continue
    if (result.id === "tailwind-config" && result.fix === "tw init") {
      try {
        spawnSync(process.execPath, [process.argv[1].replace("preflight.ts", "index.ts"), "init"], { stdio: "inherit" })
        result.autoFixed = true
        result.message += " → auto-initialized"
      } catch {}
    }
  }
}

// ─── Output ───────────────────────────────────────────────────────────────────

const passed  = results.filter((r) => r.pass).length
const failed  = results.filter((r) => !r.pass && r.id !== "typescript").length // ts is optional
const warnings = results.filter((r) => !r.pass && r.id === "typescript").length

if (jsonMode) {
  console.log(JSON.stringify({
    generatedAt: new Date().toISOString(),
    summary: { passed, failed, warnings, total: results.length },
    checks: results,
  }, null, 2))
} else {
  console.log("\n┌─────────────────────────────────────────┐")
  console.log("│     tailwind-styled preflight check    │")
  console.log("└─────────────────────────────────────────┘\n")

  for (const r of results) {
    const icon   = r.pass ? "✅" : r.id === "typescript" ? "⚠️ " : "❌"
    const status = r.autoFixed ? " [auto-fixed]" : ""
    console.log(`${icon} ${r.label}`)
    console.log(`   ${r.message}${status}`)
    if (!r.pass && r.fix && r.id !== "typescript") {
      console.log(`   Fix: ${r.fix}`)
    }
    console.log("")
  }

  const bar = "─".repeat(42)
  console.log(bar)
  if (failed === 0) {
    console.log(`✅ All checks passed (${passed}/${results.length})`)
  } else {
    console.log(`❌ ${failed} check(s) failed — see above for fixes`)
    console.log(`   Run 'tw preflight --fix' to auto-fix what's possible`)
  }
  console.log(bar + "\n")
}

if (failed > 0) process.exit(1)

export { results }
