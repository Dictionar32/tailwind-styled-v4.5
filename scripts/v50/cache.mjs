#!/usr/bin/env node
/**
 * tw cache <enable|disable|status|push|pull|clear> [remote] — Build cache (v5.0)
 *
 * Local mode (default):  cache di .tw-cache/artifacts/
 * Remote mode (S3/Redis): via REDIS_URL atau S3_BUCKET env vars
 *
 * Usage:
 *   tw cache enable                    # local cache
 *   tw cache enable s3://my-bucket     # S3 remote
 *   tw cache enable redis://localhost  # Redis remote
 *   tw cache status                    # lihat config + stats
 *   tw cache push <key> <file>         # upload artifact
 *   tw cache pull <key> <outfile>      # download artifact
 *   tw cache clear                     # hapus semua local cache
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'

const cmd     = process.argv[2]
const arg1    = process.argv[3]
const arg2    = process.argv[4]
const cacheDir = path.resolve(process.cwd(), '.tw-cache')
const cfgPath  = path.join(cacheDir, 'config.json')
const artDir   = path.join(cacheDir, 'artifacts')

fs.mkdirSync(artDir, { recursive: true })

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) }
  catch { return null }
}

function saveConfig(cfg) {
  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, updatedAt: new Date().toISOString() }, null, 2) + '\n')
}

function parseRemote(remote) {
  if (!remote || remote === 'local') return { type: 'local', url: null }
  if (remote.startsWith('s3://'))    return { type: 's3',    url: remote }
  if (remote.startsWith('redis://')) return { type: 'redis', url: remote }
  if (remote.startsWith('http'))     return { type: 'http',  url: remote }
  return { type: 'local', url: null }
}

function hashFile(filePath) {
  const h = crypto.createHash('sha256')
  h.update(fs.readFileSync(filePath))
  return h.digest('hex').slice(0, 16)
}

function localPush(key, filePath) {
  const dest = path.join(artDir, `${key}.cache`)
  fs.copyFileSync(filePath, dest)
  return { ok: true, key, bytes: fs.statSync(dest).size, location: dest }
}

function localPull(key, outPath) {
  const src = path.join(artDir, `${key}.cache`)
  if (!fs.existsSync(src)) return { ok: false, error: `Cache miss: ${key}` }
  fs.copyFileSync(src, outPath)
  return { ok: true, key, bytes: fs.statSync(src).size }
}

function cacheStats() {
  const files = fs.existsSync(artDir) ? fs.readdirSync(artDir).filter(f => f.endsWith('.cache')) : []
  const totalBytes = files.reduce((n, f) => n + fs.statSync(path.join(artDir, f)).size, 0)
  return { entries: files.length, totalBytes, totalKb: Math.round(totalBytes / 1024) }
}

// ── Commands ──────────────────────────────────────────────────────────────────

if (cmd === 'enable') {
  const remote = parseRemote(arg1)
  saveConfig({ remote: remote.url ?? 'local', type: remote.type, enabledAt: new Date().toISOString() })

  if (remote.type === 's3') {
    console.log(JSON.stringify({ ok: true, mode: 's3', url: remote.url,
      setup: 'Requires: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION env vars',
      note: 'S3 push/pull uses AWS CLI — ensure aws cli is installed' }, null, 2))
  } else if (remote.type === 'redis') {
    console.log(JSON.stringify({ ok: true, mode: 'redis', url: remote.url,
      setup: 'Requires: REDIS_URL env var (or --remote flag)',
      note: 'Redis cache uses key-value store for build artifacts' }, null, 2))
  } else {
    console.log(JSON.stringify({ ok: true, mode: 'local', cacheDir: artDir, ...cacheStats() }, null, 2))
  }
  process.exit(0)
}

if (cmd === 'status') {
  const cfg = loadConfig()
  if (!cfg) { console.log(JSON.stringify({ enabled: false, cacheDir }, null, 2)); process.exit(0) }
  const stats = cacheStats()
  console.log(JSON.stringify({ enabled: true, ...cfg, ...stats,
    env: { REDIS_URL: process.env.REDIS_URL ?? null, S3_BUCKET: process.env.S3_BUCKET ?? null }
  }, null, 2))
  process.exit(0)
}

if (cmd === 'push') {
  // tw cache push <key> <file>
  if (!arg1 || !arg2) { console.error('Usage: tw cache push <key> <file>'); process.exit(1) }
  if (!fs.existsSync(arg2)) { console.error(`File not found: ${arg2}`); process.exit(1) }

  const cfg = loadConfig()
  const remote = parseRemote(cfg?.remote)

  if (remote.type === 's3') {
    const bucket = process.env.S3_BUCKET ?? remote.url.replace('s3://', '')
    const r = spawnSync('aws', ['s3', 'cp', arg2, `s3://${bucket}/${arg1}`], { encoding: 'utf8' })
    if (r.status !== 0) { console.error(`S3 push failed: ${r.stderr}`); process.exit(1) }
    console.log(JSON.stringify({ ok: true, mode: 's3', key: arg1, bucket }, null, 2))
  } else if (remote.type === 'redis') {
    // Redis via redis-cli (available on most systems)
    const content = fs.readFileSync(arg2, 'base64')
    const r = spawnSync('redis-cli', ['-u', remote.url, 'SET', `tw:cache:${arg1}`, content], { encoding: 'utf8' })
    if (r.status !== 0) { console.error(`Redis push failed: ${r.stderr}`); process.exit(1) }
    console.log(JSON.stringify({ ok: true, mode: 'redis', key: arg1 }, null, 2))
  } else {
    const result = localPush(arg1, arg2)
    console.log(JSON.stringify(result, null, 2))
  }
  process.exit(0)
}

if (cmd === 'pull') {
  if (!arg1 || !arg2) { console.error('Usage: tw cache pull <key> <outfile>'); process.exit(1) }

  const cfg = loadConfig()
  const remote = parseRemote(cfg?.remote)

  if (remote.type === 's3') {
    const bucket = process.env.S3_BUCKET ?? remote.url.replace('s3://', '')
    const r = spawnSync('aws', ['s3', 'cp', `s3://${bucket}/${arg1}`, arg2], { encoding: 'utf8' })
    if (r.status !== 0) { console.log(JSON.stringify({ ok: false, error: 'cache miss or S3 error' }, null, 2)); process.exit(1) }
    console.log(JSON.stringify({ ok: true, mode: 's3', key: arg1, outFile: arg2 }, null, 2))
  } else if (remote.type === 'redis') {
    const r = spawnSync('redis-cli', ['-u', remote.url, 'GET', `tw:cache:${arg1}`], { encoding: 'utf8' })
    if (r.status !== 0 || !r.stdout.trim() || r.stdout.trim() === '(nil)') {
      console.log(JSON.stringify({ ok: false, error: 'cache miss' }, null, 2)); process.exit(1)
    }
    fs.writeFileSync(arg2, Buffer.from(r.stdout.trim(), 'base64'))
    console.log(JSON.stringify({ ok: true, mode: 'redis', key: arg1, outFile: arg2 }, null, 2))
  } else {
    const result = localPull(arg1, arg2)
    console.log(JSON.stringify(result, null, 2))
    if (!result.ok) process.exit(1)
  }
  process.exit(0)
}

if (cmd === 'clear') {
  const files = fs.existsSync(artDir) ? fs.readdirSync(artDir).filter(f => f.endsWith('.cache')) : []
  files.forEach(f => fs.unlinkSync(path.join(artDir, f)))
  console.log(JSON.stringify({ ok: true, cleared: files.length }, null, 2))
  process.exit(0)
}

if (cmd === 'disable') {
  if (fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath)
  console.log(JSON.stringify({ ok: true, disabled: true }, null, 2))
  process.exit(0)
}

console.error('Usage: tw cache <enable [remote]|disable|status|push <key> <file>|pull <key> <out>|clear>')
process.exit(1)
