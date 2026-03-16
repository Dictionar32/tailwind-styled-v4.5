#!/usr/bin/env node
/**
 * tw parse <file> — Oxc-native class extractor (v4.6)
 * Strategy: oxc-parser → @babel/parser → regex fallback
 */
import fs from 'node:fs'
import path from 'node:path'

const file = process.argv[2]
if (!file) { console.error('Usage: tw parse <file>'); process.exit(1) }

const abs = path.resolve(process.cwd(), file)
if (!fs.existsSync(abs)) { console.error(`File not found: ${abs}`); process.exit(1) }
let source = fs.readFileSync(abs, 'utf8')
const ext  = path.extname(abs).toLowerCase()

// ─── Sprint 9: Pre-process .vue, .svelte, .mdx → extract script + template ──

function extractFromVue(src) {
  const NL = '\n'
  const scripts = []
  let m
  const scriptRe = /<script(?:[^>]*)>([\s\S]*?)<\/script>/gi
  while ((m = scriptRe.exec(src)) !== null) scripts.push(m[1])
  const templateRe = /<template>([\s\S]*?)<\/template>/i
  const tmpl = src.match(templateRe)?.[1] ?? ''
  const classRe = /class="([^"]+)"/g
  const classes = []
  while ((m = classRe.exec(tmpl)) !== null) classes.push('const _c = () => <span className="' + m[1] + '" />')
  return scripts.join(NL) + NL + classes.join(NL)
}

function extractFromSvelte(src) {
  const NL = '\n'
  const scripts = []
  let m
  const scriptRe = /<script(?:[^>]*)>([\s\S]*?)<\/script>/gi
  while ((m = scriptRe.exec(src)) !== null) scripts.push(m[1])
  const classRe = /class="([^"]+)"|class:([a-zA-Z0-9_-]+)/g
  const markupWithoutScript = src.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
  const classes = []
  while ((m = classRe.exec(markupWithoutScript)) !== null) {
    const cls = m[1] ?? m[2]
    if (cls) classes.push('const _c = () => <span className="' + cls + '" />')
  }
  return scripts.join(NL) + NL + classes.join(NL)
}

function extractFromMdx(src) {
  const NL = '\n'
  const lines = src.split(NL)
  const jsxLines = []
  let inCodeBlock = false
  for (const line of lines) {
    if (line.startsWith('```')) { inCodeBlock = !inCodeBlock; continue }
    if (inCodeBlock) continue
    if (/^import |^export |^const |^function |className=|class=/.test(line)) {
      jsxLines.push(line)
    }
  }
  return jsxLines.join(NL)
}

if (ext === '.vue')    source = extractFromVue(source)
if (ext === '.svelte') source = extractFromSvelte(source)
if (ext === '.mdx')    source = extractFromMdx(source)

function splitClasses(str) { return (str || '').split(/\s+/).filter(Boolean) }

function extractFromExpr(node, classes) {
  if (!node) return
  const t = node.type
  if (t === 'StringLiteral' || t === 'Literal') splitClasses(node.value ?? '').forEach(c => classes.add(c))
  else if (t === 'TemplateLiteral') (node.quasis ?? []).forEach(q => splitClasses(q.value?.cooked ?? '').forEach(c => classes.add(c)))
  else if (t === 'ConditionalExpression') { extractFromExpr(node.consequent, classes); extractFromExpr(node.alternate, classes) }
  else if (t === 'LogicalExpression' || t === 'BinaryExpression') { extractFromExpr(node.left, classes); extractFromExpr(node.right, classes) }
  else if (t === 'ArrayExpression') (node.elements ?? []).forEach(el => extractFromExpr(el, classes))
  else if (t === 'CallExpression') (node.arguments ?? []).forEach(arg => extractFromExpr(arg, classes))
}

const SKIP = new Set(['loc','start','end','extra','parent','tokens','comments'])
function walkAst(node, classes) {
  if (!node || typeof node !== 'object') return
  if (node.type === 'JSXAttribute') {
    const name = node.name?.name ?? node.name?.property?.name
    if (name === 'className' || name === 'class') {
      const val = node.value
      if (val?.type === 'StringLiteral' || val?.type === 'Literal') splitClasses(val.value ?? '').forEach(c => classes.add(c))
      else if (val?.type === 'JSXExpressionContainer') extractFromExpr(val.expression, classes)
    }
  }
  if (node.type === 'TaggedTemplateExpression') {
    const n = node.tag?.name ?? node.tag?.property?.name ?? ''
    if (n === 'tw') (node.quasi?.quasis ?? []).forEach(q => splitClasses(q.value?.cooked ?? '').forEach(c => classes.add(c)))
  }
  if (node.type === 'CallExpression') {
    const n = node.callee?.name ?? node.callee?.property?.name ?? ''
    if (['twMerge','cx','cn','clsx','classnames','cv'].includes(n)) (node.arguments ?? []).forEach(a => extractFromExpr(a, classes))
  }
  for (const key of Object.keys(node)) {
    if (SKIP.has(key)) continue
    const child = node[key]
    if (Array.isArray(child)) child.forEach(c => walkAst(c, classes))
    else if (child && typeof child === 'object' && child.type) walkAst(child, classes)
  }
}

async function parseWithOxc(source, filePath) {
  const mod = await import('oxc-parser')
  if (typeof mod.parseSync !== 'function') throw new Error('API mismatch')
  const result = mod.parseSync(filePath, source, { sourceType: 'module' })
  if (result.errors?.some(e => e.severity === 'Error')) throw new Error(result.errors[0].message)
  const classes = new Set()
  walkAst(result.program, classes)
  return { mode: 'oxc-parser', classes: [...classes] }
}

async function parseWithBabel(source, filePath) {
  const { parse } = await import('@babel/parser')
  const ext = path.extname(filePath)
  const plugins = ['jsx']
  if (ext === '.ts' || ext === '.tsx') plugins.push('typescript')
  const ast = parse(source, { sourceType: 'module', plugins, errorRecovery: true })
  const classes = new Set()
  walkAst(ast.program, classes)
  return { mode: 'babel-parser', classes: [...classes] }
}

function parseWithRegex(source) {
  const classes = new Set()
  // className="..." and class="..."
  ;[/class(?:Name)?\s*=\s*["'`]([^"'`]+)["'`]/g, /tw`([^`]+)`/g].forEach(re => {
    let m; while ((m = re.exec(source)) !== null) splitClasses(m[1]).forEach(c => classes.add(c))
  })
  // twMerge('px-4', 'py-2') / cn('...') / cx('...') / clsx('...')
  const utilRe = /(?:twMerge|cn|cx|clsx|classnames)\s*\(([^)]+)\)/g
  let m
  while ((m = utilRe.exec(source)) !== null) {
    // Extract all string literals inside the call
    const strRe = /['"`]([^'"`]+)['"`]/g
    let sm
    while ((sm = strRe.exec(m[1])) !== null) splitClasses(sm[1]).forEach(c => classes.add(c))
  }
  return { mode: 'regex-fallback', classes: [...classes] }
}

const start = Date.now()
let result

// Hybrid strategy (Sprint 9):
//   .tsx/.jsx/.ts/.js → Oxc first → Babel → regex
//   .vue/.svelte/.mdx/.html → regex direct (skip Babel, already pre-processed)
const REGEX_DIRECT = new Set(['.vue', '.svelte', '.mdx', '.html'])

if (REGEX_DIRECT.has(ext)) {
  // Pre-processed source already has className= attributes — regex is fast & accurate
  result = parseWithRegex(source)
  result.mode = 'regex-fast'
} else {
  // Tier 0: native Rust binding (fastest — if compiled .node available)
  let nativeOk = false
  try {
    const native = await import('../../native/index.mjs')
    if (native.hasNativeBinding()) {
      const classes = native.parseClassesNative(source)
      result = { mode: 'native-rust', classes: Array.isArray(classes) ? classes : [] }
      nativeOk = true
    }
  } catch {}

  if (!nativeOk) {
    // Tier 1: Oxc → Tier 2: Babel → Tier 3: regex
    try { result = await parseWithOxc(source, abs) }
    catch { try { result = await parseWithBabel(source, abs) }
    catch { result = parseWithRegex(source) } }
  }
}

console.log(JSON.stringify({ file: abs, mode: result.mode, classCount: result.classes.length, classes: result.classes, parseMs: Date.now() - start }, null, 2))
