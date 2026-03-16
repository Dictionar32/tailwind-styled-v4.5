# tw lint — Known Limitations

## Overview
`tw lint [dir] [workers]` menjalankan linting Tailwind class secara paralel menggunakan worker threads.

## Limitations

### 1. Multi-threaded linting menggunakan `node:worker_threads` — Node.js 16+ diperlukan
- **Status**: Requirement
- **Impact**: Node.js < 16 tidak support worker_threads dengan baik
- **Workaround**: Upgrade ke Node.js 18 LTS (disarankan)
- **Fallback**: Single-thread mode otomatis aktif jika workers=1

### 2. Custom rules ✅ Sprint 8 done
- `--rules=path/to/rules.json` — load aturan dari file JSON
- `.tw-lint.json` di CWD — auto-loaded tanpa flag
- `--rule="pattern:message"` — inline rule
- Format: `{ id, pattern, message, severity: "error"|"warning" }`
- **Catatan**: Validasi plugin Tailwind kustom (custom utilities dari `tailwind.config.js`) — Sprint 10+

### 3. Lint report format
- **Status**: Partial
- **Impact**: Sulit diintegrasikan ke CI pipeline yang butuh structured output
- **Workaround**: Pipe output dan parse manual: `tw lint . | tee lint-result.txt`
- **Status done**: `--format json` (default) dan `--format sarif` tersedia

### 4. False positives pada class dinamis
- **Status**: Known limitation dari static analysis
- **Impact**: `tw lint` melaporkan class dari template literal sebagai "unknown" jika nilainya dinamis
  ```tsx
  // Dilaporkan sebagai error padahal valid:
  const cls = `bg-${color}-500`  // dynamic, tidak bisa divalidasi statically
  ```
- **Workaround**: Gunakan `// tw-lint-disable-next-line` comment atau masukkan ke safelist

### 5. Parallel worker tidak dibagi rata pada monorepo besar
- **Status**: Known issue
- **Impact**: Pada monorepo dengan 1000+ file, beberapa worker bisa idle sementara yang lain overloaded
- **Workaround**: Batasi scope: `tw lint packages/core/src` daripada `tw lint .`
- **Target fix**: v4.8 — work-stealing queue untuk better load balancing

### 6. `--fix` mode
- **Status**: Tidak diimplementasikan
- **Impact**: Error harus diperbaiki manual — tidak ada auto-fix
- **Target fix**: v4.8 Formatter (`tw format`) akan menghandle ini

## Konfigurasi Worker

| `workers` value | Perilaku |
|----------------|---------|
| `1` | Single thread (aman, debug-friendly) |
| `auto` (default) | `os.cpus().length - 1` workers |
| `N` | Tepat N workers |

## Exit Codes

| Code | Arti |
|------|------|
| `0` | Tidak ada error |
| `1` | Ada lint errors |
| `2` | Parse/config error |

## Changelog
- v4.2: Parallel worker mode diperkenalkan
- ✅ v4.8 done: `tw lsp` server tersedia (hover, completion, diagnostics)
- ✅ v4.8 done: `--format json` (default) dan `--format sarif`
- ✅ v4.8 done: `tw format --write` untuk auto-fix sorting

---

## Status aktual (v4.2.0 — 2026-03-16)

| Limitation | Status |
|-----------|--------|
| `--format json` | ✅ Default output (JSON) |
| `--format sarif` | ✅ Implemented — SARIF 2.1 untuk GitHub Code Scanning |
| `--fix` mode | ✅ Auto-deduplicates duplicate classes dalam className |
| Custom rules | ✅ Sprint 8 — `--rules=file`, `.tw-lint.json` auto-load, `--rule=pattern:msg` inline |
| No-exit-0 flag | ✅ Sprint 8 — `--no-exit-0`, `--severity=error|warning` |
| IDE LSP integration | ✅ `tw lsp` tersedia (Sprint 1) |
