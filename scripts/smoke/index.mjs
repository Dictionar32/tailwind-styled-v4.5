#!/usr/bin/env node
/**
 * Smoke tests — Sprint 3 hardened version.
 * Covers: core CLI, v4.6/v4.7/v4.8 scripts, plugin registry, sync, AI, cluster.
 */
import { execSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const cli = `node ${path.join("packages", "cli", "dist", "index.js")}`
const results = []

function check(label, cmd, opts = {}) {
  process.stdout.write(`  ${label}... `)
  try {
    execSync(cmd, { stdio: "pipe", timeout: 15_000, ...opts })
    console.log("✅"); results.push({ label, ok: true })
  } catch(e) {
    console.log("❌")
    if (process.env.SMOKE_VERBOSE) console.error(`    ${(e.stderr?.toString() ?? e.message).slice(0,200)}`)
    results.push({ label, ok: false })
  }
}

function checkScript(label, script, args = []) {
  process.stdout.write(`  ${label}... `)
  const r = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 15_000 })
  if (r.status === 0) { console.log("✅"); results.push({ label, ok: true }) }
  else { console.log("❌"); if(process.env.SMOKE_VERBOSE) console.error(`    ${r.stderr?.slice(0,200)}`); results.push({ label, ok: false }) }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tw-smoke-"))
const tmpSrc = path.join(tmpDir, "App.tsx")
const tmpCss = path.join(tmpDir, "out.css")
fs.writeFileSync(tmpSrc, `export const A = () => <div className="px-4 py-2 bg-blue-500" />`)
fs.writeFileSync(tmpCss, `.px-4{padding:1rem}\n.py-2{padding:.5rem}\n.unused{color:red}\n`)

console.log("\n🔵 Core CLI")
check("parse",     `${cli} parse packages/scanner/src/index.ts`)
check("transform", `${cli} transform packages/cli/src/index.ts artifacts/transform-output.js`)
check("minify",    `${cli} minify packages/cli/src/index.ts`)
check("lint",      `${cli} lint packages/cli/src 2`)
check("format",    `${cli} format packages/cli/src/index.ts`)
check("stats",     `${cli} stats packages/cli/src`)

console.log("\n🟡 Oxide pipeline (v4.6–v4.9)")
checkScript("v4.6 parse",    "scripts/v46/parse.mjs",    [tmpSrc])
checkScript("v4.7 shake",    "scripts/v47/shake-css.mjs",[tmpCss, "--classes-from", tmpDir])
checkScript("v4.9 optimize",   "scripts/v49/optimize.mjs",                 [tmpSrc, "--dedup"])
checkScript("v4.8 benchmark",  "scripts/v48/benchmark-toolchains.mjs",    [])
checkScript("v4.9 split",      "scripts/v49/split-routes.mjs",             [tmpDir])

checkScript("lsp stub mode",  "scripts/v48/lsp.mjs",       [])
checkScript("studio help",    "scripts/v45/studio.mjs",   ["--help"])

console.log("\n🟡 Plugin registry")
check("plugin list",    `node packages/plugin-registry/dist/cli.js list`)
check("plugin search",  `node packages/plugin-registry/dist/cli.js search animation`)
check("plugin dry-run", `node packages/plugin-registry/dist/cli.js install @tailwind-styled/plugin-animation --dry-run`)

// critical-css needs args; use tmpDir files created earlier
const tmpHtml = path.join(tmpDir, "smoke.html")
const tmpCssFile = path.join(tmpDir, "smoke.css")
fs.writeFileSync(tmpHtml, '<div class="px-4">test</div>')
fs.writeFileSync(tmpCssFile, '.px-4{padding:1rem}.unused{color:red}')
checkScript("critical-css", "scripts/v49/critical-css.mjs", [tmpHtml, tmpCssFile])
checkScript("adopt list",     "scripts/v50/adopt.mjs",         [])

console.log("\n🟢 Studio & Sync")
checkScript("sync init",    "scripts/v45/sync.mjs", ["init"])
checkScript("sync push css","scripts/v45/sync.mjs", ["push", "--to=css"])
checkScript("preflight --json", "--experimental-strip-types", ["packages/cli/src/preflight.ts", "--json"])
checkScript("deploy dry-run",    "packages/cli/dist/index.js",  ["deploy", "--dry-run"])
checkScript("ai button",    "scripts/v45/ai.mjs",   ["primary button"])
checkScript("ai card",      "scripts/v45/ai.mjs",   ["card component"])

console.log("\n🟢 Cluster & Cache")
checkScript("cluster init",  "scripts/v50/cluster.mjs", ["init", "2"])
checkScript("cluster status","scripts/v50/cluster.mjs", ["status"])
checkScript("cache enable",  "scripts/v50/cache.mjs",   ["enable", "local"])
checkScript("cache status",  "scripts/v50/cache.mjs",   ["status"])

fs.rmSync(tmpDir, { recursive: true, force: true })

const passed = results.filter(r => r.ok).length
const failed = results.filter(r => !r.ok).length
console.log(`\n${"─".repeat(50)}`)
console.log(`Smoke: ${passed} passed, ${failed} failed`)
if (failed > 0) {
  console.error(`Failed: ${results.filter(r=>!r.ok).map(r=>r.label).join(", ")}`)
  process.exit(1)
}
console.log("✅ All smoke tests passed")

console.log("\n🔵 v4.3–v4.5 commands")
checkScript("audit deprecated",  "scripts/v45/audit.mjs",  ["--scope=deprecated", "--json"])
checkScript("audit a11y",        "scripts/v45/audit.mjs",  ["--scope=a11y", "--json"])
checkScript("audit performance", "scripts/v45/audit.mjs",  ["--scope=performance", "--json"])
checkScript("ai button",         "scripts/v45/ai.mjs",     ["primary button"])
checkScript("ai card",           "scripts/v45/ai.mjs",     ["card component"])
checkScript("ai --provider flag","scripts/v45/ai.mjs",     ["button", "--provider=anthropic"])
checkScript("sync init",         "scripts/v45/sync.mjs",   ["init"])
checkScript("figma help",        "scripts/v45/figma-sync.mjs", ["help"])
checkScript("shared LRUCache",   "-e",
  ["const {LRUCache}=await import('./packages/shared/src/cache.ts').catch(()=>import('./packages/shared/dist/index.js'));const c=new LRUCache(3);c.set('a',1);if(c.get('a')!==1)throw new Error('LRU fail')"])

console.log("\n🔵 Sprint 6 — Registry, Remote, Route CSS")
checkScript("registry list",        "scripts/v45/registry.mjs", ["list", "--store=/tmp/tw-smoke-registry"])
checkScript("registry info missing","scripts/v45/registry.mjs", ["info", "nonexistent", "--store=/tmp/tw-smoke-registry"])
checkScript("sync init",            "scripts/v45/sync.mjs",     ["init"])
checkScript("sync help (no cmd)",   "scripts/v45/sync.mjs",     [])
checkScript("cluster-server file",  "-e", ["const fs=require('fs'); if(!fs.existsSync('scripts/v50/cluster-server.mjs'))throw new Error('missing')"])
checkScript("route-css mw exists",  "-e", ["const fs=require('fs'); if(!fs.existsSync('packages/next/src/routeCssMiddleware.ts'))throw new Error('missing')"])

console.log("\n🔵 Sprint 6 additional checks")
checkScript("metrics --host", "scripts/v50/metrics.mjs", ["--help"])
checkScript("registry serve help", "scripts/v45/registry.mjs", ["help"])
