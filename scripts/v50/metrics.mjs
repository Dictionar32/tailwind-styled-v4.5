#!/usr/bin/env node
/**
 * tw metrics [port] — Real-time metrics server (v5.0)
 *
 * HTTP server yang expose build metrics secara real-time.
 * Beda dari dashboard: metrics endpoint ini untuk konsumsi programatik
 * (monitoring tools, CI dashboards, Grafana, dll).
 *
 * Endpoints:
 *   GET /metrics         → Prometheus-style text metrics
 *   GET /metrics/json    → JSON metrics snapshot
 *   GET /metrics/history → JSON array ringkasan builds terkini
 *   POST /metrics/push   → Terima metrics dari engine (JSON body)
 *   GET /health          → { ok: true }
 *
 * Format Prometheus:
 *   tw_build_duration_ms{route="/"} 83
 *   tw_class_count{} 247
 *   tw_css_bytes{route="/"} 8420
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const port     = Number(process.argv[2] ?? 3030)
const host     = process.argv.find(a => a.startsWith('--host='))?.split('=')[1] ?? process.env.TW_METRICS_HOST ?? '0.0.0.0'
const METRICS_FILE   = path.join(process.cwd(), '.tw-cache', 'metrics.json')
const HISTORY_FILE   = path.join(process.cwd(), '.tw-cache', 'metrics-history.jsonl')
const MAX_HISTORY    = 200

// ─── In-memory store ──────────────────────────────────────────────────────────

let latest = {
  generatedAt: new Date().toISOString(),
  buildMs: null, scanMs: null,
  classCount: null, fileCount: null,
  cssBytes: null, memoryMb: null,
  mode: 'idle',
  labels: {},
}
const history = []

function push(data) {
  latest = { ...latest, ...data, generatedAt: new Date().toISOString() }
  history.push({ ...latest })
  if (history.length > MAX_HISTORY) history.shift()
}

// ─── Load initial metrics from file ───────────────────────────────────────────

function tryLoadFile() {
  try {
    if (fs.existsSync(METRICS_FILE)) {
      const data = JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8'))
      if (data.generatedAt !== latest.generatedAt) push(data)
    }
  } catch {}
}

tryLoadFile()

// Poll metrics file for updates from engine
setInterval(tryLoadFile, 2000)

// ─── Prometheus text format renderer ─────────────────────────────────────────

function toPrometheus(m) {
  const lines = [
    `# HELP tw_build_duration_ms Build duration in milliseconds`,
    `# TYPE tw_build_duration_ms gauge`,
    `tw_build_duration_ms ${m.buildMs ?? 'NaN'}`,
    ``,
    `# HELP tw_scan_duration_ms Scan duration in milliseconds`,
    `# TYPE tw_scan_duration_ms gauge`,
    `tw_scan_duration_ms ${m.scanMs ?? 'NaN'}`,
    ``,
    `# HELP tw_class_count Total unique Tailwind classes found`,
    `# TYPE tw_class_count gauge`,
    `tw_class_count ${m.classCount ?? 'NaN'}`,
    ``,
    `# HELP tw_file_count Total source files scanned`,
    `# TYPE tw_file_count gauge`,
    `tw_file_count ${m.fileCount ?? 'NaN'}`,
    ``,
    `# HELP tw_css_bytes Total CSS output size in bytes`,
    `# TYPE tw_css_bytes gauge`,
    `tw_css_bytes ${m.cssBytes ?? 'NaN'}`,
    ``,
    `# HELP tw_memory_heap_mb Heap memory usage in MB`,
    `# TYPE tw_memory_heap_mb gauge`,
    `tw_memory_heap_mb ${m.memoryMb?.heapUsed ?? 'NaN'}`,
    ``,
    `# HELP tw_memory_rss_mb RSS memory usage in MB`,
    `# TYPE tw_memory_rss_mb gauge`,
    `tw_memory_rss_mb ${m.memoryMb?.rss ?? 'NaN'}`,
    ``,
    `# HELP tw_build_total Total builds recorded`,
    `# TYPE tw_build_total counter`,
    `tw_build_total ${history.length}`,
  ]
  return lines.join('\n') + '\n'
}

// ─── HTTP server ──────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`)

  if (url.pathname === '/health') {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ ok: true, builds: history.length }))
    return
  }

  if (url.pathname === '/metrics' && req.method === 'GET') {
    // Default: Prometheus format
    const accept = req.headers.accept ?? ''
    if (accept.includes('application/json')) {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(latest, null, 2))
    } else {
      res.setHeader('content-type', 'text/plain; version=0.0.4; charset=utf-8')
      res.end(toPrometheus(latest))
    }
    return
  }

  if (url.pathname === '/metrics/json') {
    res.setHeader('content-type', 'application/json')
    res.setHeader('cache-control', 'no-cache')
    res.end(JSON.stringify(latest, null, 2))
    return
  }

  if (url.pathname === '/metrics/history') {
    const limit = Number(url.searchParams.get('limit') ?? 50)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(history.slice(-limit)))
    return
  }

  if (url.pathname === '/metrics/push' && req.method === 'POST') {
    let body = ''
    req.on('data', chunk => (body += chunk))
    req.on('end', () => {
      try {
        const data = JSON.parse(body)
        push(data)
        // Write to metrics.json (dashboard IPC) + append to history JSONL
        try {
          fs.mkdirSync(path.dirname(METRICS_FILE), { recursive: true })
          fs.writeFileSync(METRICS_FILE, JSON.stringify(latest, null, 2))
          fs.appendFileSync(HISTORY_FILE, JSON.stringify(latest) + '\n')
        } catch {}
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, received: Object.keys(data).length }))
      } catch {
        res.statusCode = 400
        res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }))
      }
    })
    return
  }

  res.statusCode = 404
  res.end('Not found')
})

server.listen(port, host, () => {
  const displayHost = host === '0.0.0.0' ? 'localhost' : host
console.log(`[tw metrics] Metrics server: http://${displayHost}:${port}/metrics`)
console.log(`[tw metrics] Bound to: ${host}:${port}  (use --host=127.0.0.1 for local-only)`)
  console.log(`[tw metrics] Prometheus:     http://localhost:${port}/metrics`)
  console.log(`[tw metrics] JSON:           http://localhost:${port}/metrics/json`)
  console.log(`[tw metrics] Push endpoint:  POST http://localhost:${port}/metrics/push`)
  console.log(`[tw metrics] History:        http://localhost:${port}/metrics/history`)
})
