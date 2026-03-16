# tw parse — Known Limitations

## Overview
`tw parse <file>` menggunakan Oxc parser jika tersedia, fallback ke regex bila tidak.

## Limitations

### 1. Oxc parser bersifat opsional
- **Status**: Opsional dependency (`oxc-parser` tidak ada di `package.json` utama)
- **Impact**: Tanpa Oxc, parser jatuh ke regex sederhana — tidak mendeteksi class dalam JSX expression yang kompleks
- **Workaround**: Install manual `npm install oxc-parser`
- **Target fix**: v4.6 — integrasi native Rust langsung ke pipeline

### 2. Template literal expressions tidak sepenuhnya didukung (mode regex)
- **Status**: Partial
- **Impact**: Class dalam `cn(\`...\`)` atau `clsx(...)` nested bisa terlewat di mode fallback
- **Workaround**: Gunakan mode `tw parse` dengan Oxc aktif, atau gunakan `scanner` package langsung
- **Target fix**: v4.5 AST parser sudah handle ini di `packages/scanner`

### 3. File besar (>10MB) dilewati
- **Status**: By design
- **Impact**: Generated files atau bundle artifacts tidak di-scan
- **Workaround**: Tidak ada — ini intentional untuk performa

### 4. `.vue` `.svelte` `.mdx` ✅ Sprint 9 done
- **Status**: Belum diimplementasikan
- **Impact**: `tw parse App.vue` akan output 0 class
- **Workaround**: Gunakan `packages/scanner` yang sudah support `.vue` via template-handler
- **Target fix**: v4.5 adapter Vue/Svelte

### 5. Dynamic class names tidak terdeteksi
- **Status**: By design (static analysis only)
- **Impact**: `const cls = condition ? 'bg-red-500' : 'bg-blue-500'` → hanya terdeteksi jika string literal langsung
- **Workaround**: Gunakan safelist di config Tailwind untuk class dinamis

## Mode Operasi

| Mode | Kondisi | Kualitas Parse |
|------|---------|---------------|
| `oxc-parser` | `oxc-parser` package terinstall | ✅ Penuh — JSX, TypeScript, template literal |
| `fallback-regex` | Default tanpa Oxc | ⚠️ Terbatas — hanya string literal sederhana |

## Contoh Output

```json
{
  "file": "src/App.tsx",
  "mode": "oxc-parser",
  "classLikeAttributes": 12
}
```

## Changelog
- v4.2: Fallback regex mode ditambahkan untuk CI compatibility
- v4.1: Oxc optional import diperkenalkan
- Sprint 9+ planned: Native Rust pipeline tanpa fallback
