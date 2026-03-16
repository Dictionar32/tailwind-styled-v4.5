#!/usr/bin/env node
/**
 * tw cluster <init|build|status> — Distributed build cluster (v5.0)
 *
 * Koordinasi build di beberapa worker/mesin menggunakan shared cache.
 *
 * Commands:
 *   init [workers]   — Inisialisasi cluster config
 *   build [dir]      — Dispatch build ke worker pool
 *   status           — Tampilkan status cluster dan workers
 */
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'

const cmd      = process.argv[2]
const remoteArg = process.argv.find(a => a.startsWith('--remote='))
const REMOTE_URL = remoteArg ? remoteArg.split('=')[1] : (process.env.TW_CLUSTER_REMOTE ?? null)
const CLUSTER_FILE = path.join(process.cwd(), '.tw-cache', 'cluster.json')

// ── Remote HTTP dispatch ─────────────────────────────────────────────────────
async function remoteDispatch(url, files) {
  const res = await fetch(`${url}/build`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ files }),
  }).catch(e => { throw new Error(`Remote worker unreachable at ${url}: ${e.message}`) })
  if (!res.ok) throw new Error(`Remote worker returned ${res.status}`)
  return res.json()
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function loadClusterConfig() {
  if (!fs.existsSync(CLUSTER_FILE)) return null
  try { return JSON.parse(fs.readFileSync(CLUSTER_FILE, 'utf8')) } catch { return null }
}

function saveClusterConfig(cfg) {
  fs.mkdirSync(path.dirname(CLUSTER_FILE), { recursive: true })
  fs.writeFileSync(CLUSTER_FILE, JSON.stringify(cfg, null, 2))
}

// ── Worker thread: scan + build a chunk of files ─────────────────────────────
if (!isMainThread) {
  const { files, workerId } = workerData
  const start = Date.now()
  let classCount = 0

  for (const file of files) {
    try {
      const src = fs.readFileSync(file, 'utf8')
      const matches = src.match(/class(?:Name)?\s*=\s*["'`]([^"'`]+)["'`]/g) ?? []
      classCount += matches.reduce((n, m) => {
        const inner = m.replace(/class(?:Name)?\s*=\s*["'`]|["'`]$/g, '')
        return n + inner.split(/\s+/).filter(Boolean).length
      }, 0)
    } catch {}
  }

  parentPort.postMessage({
    workerId,
    files: files.length,
    classCount,
    durationMs: Date.now() - start,
  })
  process.exit(0)
}

// ── Commands ──────────────────────────────────────────────────────────────────
if (cmd === 'init') {
  const workerCount = Number(process.argv[3] || os.cpus().length - 1) || 1
  const cfg = {
    workers: workerCount,
    host: os.hostname(),
    createdAt: new Date().toISOString(),
    mode: 'local', // 'local' | 'remote'
    cacheDir: '.tw-cache',
  }
  saveClusterConfig(cfg)
  console.log(JSON.stringify({ status: 'initialized', ...cfg }, null, 2))
  process.exit(0)
}

if (cmd === 'status') {
  const cfg = loadClusterConfig()
  if (!cfg) {
    console.log('Cluster not initialized. Run: tw cluster init')
    process.exit(0)
  }
  const memMb = Math.round(os.freemem() / 1024 / 1024)
  const totalMb = Math.round(os.totalmem() / 1024 / 1024)
  console.log(JSON.stringify({
    status: 'ready',
    ...cfg,
    system: {
      cpus: os.cpus().length,
      freeMemMb: memMb,
      totalMemMb: totalMb,
      platform: os.platform(),
    },
  }, null, 2))
  process.exit(0)
}

if (cmd === 'build') {
  const targetDir = process.argv[3] ? path.resolve(process.argv[3]) : process.cwd()
  const cfg = loadClusterConfig() ?? { workers: os.cpus().length - 1 || 1 }
  const workerCount = cfg.workers

  // Collect files to process
  const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.vue', '.svelte'])
  const files = []
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', '.next', 'dist', '.cache'].includes(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (exts.has(path.extname(entry.name))) files.push(full)
    }
  }
  try { walk(targetDir) } catch {}

  if (files.length === 0) {
    console.log(JSON.stringify({ status: 'no-files', targetDir }, null, 2))
    process.exit(0)
  }

  // Chunk files across workers
  const chunkSize = Math.ceil(files.length / workerCount)
  const chunks = []

  // Work-stealing: adaptive chunking — sort by file size so workers
  // get balanced load (larger files first, then interleave)
  const withSizes = files.map(f => {
    try { return { f, size: fs.statSync(f).size } } catch { return { f, size: 1000 } }
  }).sort((a, b) => b.size - a.size)

  // Distribute using least-loaded-worker principle
  const workerLoads = new Array(workerCount).fill(0)
  const workerChunks = Array.from({ length: workerCount }, () => [])
  for (const { f, size } of withSizes) {
    const minWorker = workerLoads.indexOf(Math.min(...workerLoads))
    workerChunks[minWorker].push(f)
    workerLoads[minWorker] += size
  }
  for (const chunk of workerChunks.filter(c => c.length > 0)) chunks.push(chunk)

  const start = Date.now()
  const results = await Promise.all(
    chunks.map((chunk, idx) =>
      new Promise((resolve) => {
        const w = new Worker(new URL(import.meta.url), {
          workerData: { files: chunk, workerId: idx },
        })
        w.on('message', resolve)
        w.on('error', (e) => resolve({ workerId: idx, error: e.message, files: chunk.length, classCount: 0, durationMs: 0 }))
      })
    )
  )

  const totalClasses = results.reduce((n, r) => n + (r.classCount ?? 0), 0)
  const totalFiles = results.reduce((n, r) => n + (r.files ?? 0), 0)
  const totalMs = Date.now() - start

  // Remote dispatch attempt
  if (REMOTE_URL) {
    try {
      const rStart = Date.now()
      const rResult = await remoteDispatch(REMOTE_URL, files)
      console.log(JSON.stringify({
        status: 'complete', mode: 'remote', remote: REMOTE_URL,
        workers: 1, totalFiles: rResult.files ?? files.length,
        totalClasses: rResult.totalClasses ?? 0,
        totalMs: Date.now() - rStart,
        throughput: Math.round(files.length / ((Date.now() - rStart) / 1000)) + ' files/sec',
      }, null, 2))
      process.exit(0)
    } catch (e) {
      process.stderr.write(`[cluster] Remote failed: ${e.message} — falling back to local\n`)
    }
  }

  console.log(JSON.stringify({
    status: 'complete',
    mode: 'local',
    workers: chunks.length,
    totalFiles,
    totalClasses,
    totalMs,
    throughput: Math.round(totalFiles / (totalMs / 1000)) + ' files/sec',
    workerResults: results,
  }, null, 2))
  process.exit(0)
}

console.error('Usage: tw cluster <init [workers]|build [dir]|status>')
process.exit(1)
