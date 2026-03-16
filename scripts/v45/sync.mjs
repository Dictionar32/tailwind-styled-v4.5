#!/usr/bin/env node
/**
 * tw sync <init|pull|push|diff> — Design Token Sync (v4.5)
 *
 * Sync design tokens antara kode dan design tools (Figma, Style Dictionary, dll).
 * Format: W3C Design Token Community Group (DTCG) JSON.
 *
 * Commands:
 *   init            Buat tokens.sync.json dengan struktur awal
 *   pull [--from=figma|file] Import tokens dari sumber eksternal
 *   push [--to=css|tailwind] Export tokens ke target
 *   diff            Tampilkan perbedaan antara tokens.sync.json dan CSS variables
 *
 * Usage:
 *   tw sync init
 *   tw sync pull --from=tokens.json
 *   tw sync push --to=css --out=tokens.css
 *   tw sync diff
 */

import fs from 'node:fs'
import path from 'node:path'

const cmd = process.argv[2]
const argMap = new Map(
  process.argv.slice(3).map(a => {
    const [k, v] = a.replace(/^--/, '').split('=')
    return [k, v ?? 'true']
  })
)

const TOKEN_FILE = path.join(process.cwd(), 'tokens.sync.json')

// ─── Default token structure (W3C DTCG format) ────────────────────────────────
const DEFAULT_TOKENS = {
  version: 1,
  updatedAt: new Date().toISOString(),
  tokens: {
    color: {
      primary: { $value: '#3b82f6', $type: 'color', $description: 'Primary brand color' },
      secondary: { $value: '#8b5cf6', $type: 'color', $description: 'Secondary brand color' },
      danger: { $value: '#ef4444', $type: 'color', $description: 'Danger/error color' },
      success: { $value: '#22c55e', $type: 'color', $description: 'Success color' },
      warning: { $value: '#f59e0b', $type: 'color', $description: 'Warning color' },
      text: {
        primary: { $value: '#1e293b', $type: 'color' },
        secondary: { $value: '#64748b', $type: 'color' },
        muted: { $value: '#94a3b8', $type: 'color' },
      },
    },
    spacing: {
      xs: { $value: '0.25rem', $type: 'dimension' },
      sm: { $value: '0.5rem', $type: 'dimension' },
      md: { $value: '1rem', $type: 'dimension' },
      lg: { $value: '1.5rem', $type: 'dimension' },
      xl: { $value: '2rem', $type: 'dimension' },
    },
    typography: {
      fontFamily: {
        sans: { $value: 'ui-sans-serif, system-ui, sans-serif', $type: 'fontFamily' },
        mono: { $value: 'ui-monospace, monospace', $type: 'fontFamily' },
      },
      fontSize: {
        sm: { $value: '0.875rem', $type: 'dimension' },
        base: { $value: '1rem', $type: 'dimension' },
        lg: { $value: '1.125rem', $type: 'dimension' },
        xl: { $value: '1.25rem', $type: 'dimension' },
        '2xl': { $value: '1.5rem', $type: 'dimension' },
      },
    },
    radius: {
      sm: { $value: '0.25rem', $type: 'dimension' },
      md: { $value: '0.375rem', $type: 'dimension' },
      lg: { $value: '0.5rem', $type: 'dimension' },
      full: { $value: '9999px', $type: 'dimension' },
    },
  },
}

// ─── Nested $value resolver (Sprint 7 — multi-level reference support) ────────
function resolveTokenValue(val, allTokens, depth = 0) {
  if (typeof val !== 'string' || depth > 8) return val
  // {color.primary} style reference
  const refMatch = val.match(/^\{([^}]+)\}$/)
  if (!refMatch) return val
  const parts = refMatch[1].split('.')
  let cursor = allTokens
  for (const part of parts) {
    cursor = cursor?.[part]
    if (cursor === undefined || cursor === null) return val
  }
  const resolved = cursor?.$value ?? cursor
  if (resolved === undefined) return val
  return resolveTokenValue(String(resolved), allTokens, depth + 1)
}

// ─── Token → CSS converter ────────────────────────────────────────────────────
function tokensToCss(tokens, prefix = '', vars = [], allTokens = tokens) {
  for (const [key, val] of Object.entries(tokens)) {
    const varName = `--${[prefix, key].filter(Boolean).join('-')}`
    if (val.$value !== undefined) {
      // Resolve nested references (e.g. {color.primary} → actual value)
      const resolved = resolveTokenValue(String(val.$value), allTokens)
      vars.push(`  ${varName}: ${resolved};`)
    } else if (typeof val === 'object' && !val.$type) {
      tokensToCss(val, [prefix, key].filter(Boolean).join('-'), vars, allTokens)
    }
  }
  return vars
}

// ─── Token → Tailwind CSS @theme converter ────────────────────────────────────
function tokensToTailwindTheme(tokens) {
  const lines = ['@theme {']
  const vars = tokensToCss(tokens)
  lines.push(...vars)
  lines.push('}')
  return lines.join('\n')
}

// ─── Commands ─────────────────────────────────────────────────────────────────
if (cmd === 'init') {
  if (fs.existsSync(TOKEN_FILE)) {
    console.log(`tokens.sync.json already exists at ${TOKEN_FILE}`)
    console.log('Use `tw sync diff` to see changes, or delete the file to reinitialize.')
    process.exit(0)
  }
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(DEFAULT_TOKENS, null, 2) + '\n')
  console.log(`✅ Initialized ${TOKEN_FILE}`)
  console.log(`   ${Object.keys(DEFAULT_TOKENS.tokens).join(', ')} token categories`)
  console.log(`\nNext steps:`)
  console.log(`   tw sync push --to=css        # Export to CSS variables`)
  console.log(`   tw sync push --to=tailwind   # Export to @theme block`)
  process.exit(0)
}

if (cmd === 'pull') {
  const from = argMap.get('from') ?? null
  if (!from || from === 'true') {
    console.error('Usage: tw sync pull --from=<file.json|figma>')
    process.exit(1)
  }

  if (from === 'figma') {
    // Delegate to figma-sync.mjs
    const figmaScript = new URL('./figma-sync.mjs', import.meta.url).pathname
    const { spawnSync } = await import('node:child_process')
    const result = spawnSync(process.execPath, [figmaScript, 'pull', ...process.argv.slice(4)], { stdio: 'inherit' })
    process.exit(result.status ?? 0)
  }

  // Pull from local JSON file
  const sourcePath = path.resolve(process.cwd(), from)
  if (!fs.existsSync(sourcePath)) {
    console.error(`Source file not found: ${sourcePath}`)
    process.exit(1)
  }

  let incoming
  try { incoming = JSON.parse(fs.readFileSync(sourcePath, 'utf8')) }
  catch { console.error('Failed to parse source file as JSON'); process.exit(1) }

  // Merge with existing tokens
  let existing = { version: 1, tokens: {} }
  if (fs.existsSync(TOKEN_FILE)) {
    try { existing = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) } catch {}
  }

  const merged = { ...existing, tokens: { ...existing.tokens, ...incoming.tokens ?? incoming }, updatedAt: new Date().toISOString() }
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(merged, null, 2) + '\n')
  console.log(`✅ Pulled tokens from ${from} → ${TOKEN_FILE}`)
  process.exit(0)
}

if (cmd === 'push') {
  if (!fs.existsSync(TOKEN_FILE)) {
    console.error('tokens.sync.json not found. Run `tw sync init` first.')
    process.exit(1)
  }

  const tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))
  const to  = argMap.get('to') ?? 'css'
  const out = argMap.get('out') ?? null

  let content
  if (to === 'tailwind') {
    content = tokensToTailwindTheme(tokens.tokens ?? tokens)
  } else {
    // CSS variables
    const vars = tokensToCss(tokens.tokens ?? tokens)
    content = `:root {\n${vars.join('\n')}\n}`
  }

  if (out) {
    const outPath = path.resolve(process.cwd(), out)
    fs.writeFileSync(outPath, content + '\n')
    console.log(`✅ Pushed tokens to ${outPath}`)
  } else {
    console.log(content)
  }
  process.exit(0)
}

if (cmd === 'diff') {
  if (!fs.existsSync(TOKEN_FILE)) {
    console.error('tokens.sync.json not found. Run `tw sync init` first.')
    process.exit(1)
  }
  const tokens = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))
  const vars = tokensToCss(tokens.tokens ?? tokens)
  console.log(`tokens.sync.json — ${vars.length} CSS variables:`)
  console.log(vars.join('\n'))
  process.exit(0)
}

// Figma sync sub-commands — delegasi ke figma-sync.mjs
if (cmd === 'figma') {
  const subCmd = process.argv[3]
  if (!subCmd) {
    console.error('Usage: tw sync figma <pull|push|diff> [--dry-run]')
    process.exit(1)
  }
  const figmaScript = new URL('./figma-sync.mjs', import.meta.url).pathname
  const { spawnSync } = await import('node:child_process')
  const result = spawnSync(process.execPath, [figmaScript, subCmd, ...process.argv.slice(4)], {
    stdio: 'inherit'
  })
  process.exit(result.status ?? 0)
}

// Remote URL provider — pull from S3/CDN/HTTP URL
// Usage: tw sync pull --from=https://cdn.example.com/tokens.json
// Usage: tw sync pull --from=s3://my-bucket/design-tokens/tokens.json
if (cmd === 'pull') {
  const fromArg = process.argv.find(a => a.startsWith('--from='))?.split('=').slice(1).join('=')
  // s3:// URL → convert to presigned HTTP using AWS SDK or env-configured endpoint
  let resolvedFromArg = fromArg
  if (fromArg?.startsWith('s3://')) {
    const s3Endpoint = process.env.AWS_ENDPOINT_URL ?? process.env.TW_S3_ENDPOINT
    const bucket = fromArg.slice(5).split('/')[0]
    const key    = fromArg.slice(5).split('/').slice(1).join('/')
    if (s3Endpoint) {
      resolvedFromArg = `${s3Endpoint}/${bucket}/${key}`
      process.stderr.write(`[sync] Resolved s3:// to ${resolvedFromArg}\n`)
    } else {
      // Try AWS SDK if available
      try {
        const { GetObjectCommand, S3Client } = await import('@aws-sdk/client-s3')
        const client = new S3Client({})
        const cmd = new GetObjectCommand({ Bucket: bucket, Key: key })
        const response = await client.send(cmd)
        const body = await response.Body?.transformToString()
        if (!body) throw new Error('Empty S3 response')
        const remoteData = JSON.parse(body)
        let existing = { version: 1, tokens: {} }
        if (fs.existsSync(TOKEN_FILE)) {
          try { existing = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) } catch {}
        }
        const merged = { ...existing, tokens: { ...existing.tokens, ...(remoteData.tokens ?? remoteData) },
          remoteSource: fromArg, updatedAt: new Date().toISOString() }
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(merged, null, 2) + '\n')
        console.log(`[sync] ✅ Pulled tokens from ${fromArg} (AWS SDK) → ${TOKEN_FILE}`)
        process.exit(0)
      } catch (e) {
        if (!e.message?.includes('Cannot find package')) {
          console.error(`[sync] ❌ S3 pull failed: ${e.message}`)
          process.exit(1)
        }
        console.error(`[sync] ❌ s3:// URL requires AWS_ENDPOINT_URL env var or @aws-sdk/client-s3`)
        console.error(`[sync]    Set: AWS_ENDPOINT_URL=https://s3.amazonaws.com and try again`)
        console.error(`[sync]    Or:  aws s3 cp ${fromArg} tokens.json && tw sync pull --from=tokens.json`)
        process.exit(1)
      }
    }
  }

  if (resolvedFromArg && (resolvedFromArg.startsWith('http://') || resolvedFromArg.startsWith('https://'))) {
    // Re-bind fromArg for the HTTP fetch path below
    // (replacement for original fromArg check)
    try {
      process.stderr.write(`[sync] Fetching tokens from ${fromArg}...\n`)
      const res = await fetch(fromArg)
      if (!res.ok) { console.error(`[sync] HTTP ${res.status}: ${fromArg}`); process.exit(1) }
      const remoteData = await res.json()

      // Merge with existing
      let existing = { version: 1, tokens: {} }
      if (fs.existsSync(TOKEN_FILE)) {
        try { existing = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')) } catch {}
      }
      const merged = { ...existing, tokens: { ...existing.tokens, ...(remoteData.tokens ?? remoteData) },
        remoteSource: fromArg, updatedAt: new Date().toISOString() }
      fs.writeFileSync(TOKEN_FILE, JSON.stringify(merged, null, 2) + '\n')
      console.log(`[sync] ✅ Pulled tokens from ${effectiveUrl} → ${TOKEN_FILE}`)
      const count = Object.keys(merged.tokens).length
      console.log(`[sync] Token groups: ${count}`)
    } catch (e) {
      console.error(`[sync] ❌ Pull failed: ${e.message}`)
      process.exit(1)
    }
    process.exit(0)
  }
}
}

// Remote push — push tokens to HTTP endpoint
// Usage: tw sync push --to-url=https://tokens.example.com/api/update
if (cmd === 'push') {
  const toUrlArg = process.argv.find(a => a.startsWith('--to-url='))?.split('=').slice(1).join('=')
  if (toUrlArg) {
    if (!fs.existsSync(TOKEN_FILE)) {
      console.error(`[sync] ${TOKEN_FILE} not found. Run 'tw sync init' first.`)
      process.exit(1)
    }
    try {
      const local = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))
      process.stderr.write(`[sync] Pushing tokens to ${toUrlArg}...\n`)
      const res = await fetch(toUrlArg, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
          ...(process.env.TW_SYNC_TOKEN ? { authorization: `Bearer ${process.env.TW_SYNC_TOKEN}` } : {}) },
        body: JSON.stringify(local),
      })
      if (!res.ok) { console.error(`[sync] ❌ Push failed: HTTP ${res.status}`); process.exit(1) }
      console.log(`[sync] ✅ Tokens pushed to ${toUrlArg}`)
    } catch (e) {
      console.error(`[sync] ❌ Push failed: ${e.message}`)
      process.exit(1)
    }
    process.exit(0)
  }
}

console.error('Usage: tw sync <init|pull|push|diff|figma>')
console.error('  Remote: tw sync pull --from=https://cdn.example.com/tokens.json')
console.error('          tw sync push --to-url=https://api.example.com/tokens')
process.exit(1)
