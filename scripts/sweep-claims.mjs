#!/usr/bin/env node
// Structural claims sweep (TAK-150, U6 P1.1). Reads every .mdx page and emits one record per
// front-matter title/description, heading, markdown table row, list item, sentence, and JSX
// attribute value, with NO keyword filter. Every record has an id, file:line, kind, text and a
// hint. The hint ("claim-shaped" or "plain") only sorts the output; it never removes a record,
// so a verb class nobody listed cannot hide a claim.
//
// Also sweeps README.md, docs.json descriptions and assistant.js string literals.
// A second pass (line coverage) maps every line that carries text, outside code fences and
// front-matter keys, to at least one record by file:line, and prints each uncovered line.
//
// Usage:
//   node scripts/sweep-claims.mjs [--root DIR] [--format jsonl|tsv|summary] [--out FILE]
//        [--coverage] [--filter claim-shaped|legacy] [--no-attributes] [--drop-record TEXT]
// `--filter claim-shaped` and `--no-attributes` exist so the tests can show the bites
// (A1.8): turning either on must make the fixture test fail.
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERBS =
  /detect|catch|scan|block|flag|support|integrat|never|always|every|all\b|automatic|real.time|instant|guarantee|tokeniz|strip|protect|learn|index|compliant|replac|swap|redact|encrypt|zero|forward secrecy|validat|enforc|prevent|ensur|isolat|monitor|verif|audit|tamper|immutable|secur|safe|private/i
// No trailing \b after + or %: "30+" and "99.9%" must match (R1 C1).
export const NUMBERS = /[0-9][0-9,.]*(\+|%| ?(ms|s|MB|KB|patterns|rules|roles|permissions|categories))/i

// The first, narrower keyword filter the R2 probe measured (340 claim-shaped lines dropped). It
// exists only so the test can show that re-introducing a keyword filter makes the fixture fail.
export const LEGACY_FILTER =
  /detect|catch|scan|block|flag|support|integrat|never|always|every|automatic|tokeniz|strip|protect|learn|index|replac|swap/i

export function hintFor(text, { numbers = NUMBERS } = {}) {
  return VERBS.test(text) || numbers.test(text) ? 'claim-shaped' : 'plain'
}

const ATTR_ALWAYS = new Set(['title', 'description', 'label', 'alt', 'placeholder', 'tooltip', 'sidebarTitle'])
const ATTR_NEVER = new Set(['href', 'src', 'icon', 'className', 'id', 'key', 'target', 'rel', 'type', 'name', 'to', 'url'])

function stripQuotes(v) {
  v = v.trim()
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1)
  return v
}

// Split prose into sentences. Inline code and common abbreviations are masked first.
export function splitSentences(text) {
  const masked = text
    .replace(/`[^`]*`/g, (m) => m.replace(/[.!?]/g, '\u0001'))
    .replace(/\b(e\.g|i\.e|etc|vs|v\d+|approx|No)\./g, (m) => m.replace('.', '\u0001'))
    .replace(/(\d)\.(\d)/g, '$1\u0001$2')
    .replace(/\]\([^)]*\)/g, (m) => m.replace(/[.!?]/g, '\u0001'))
  const out = []
  let start = 0
  const re = /([.!?])(\s+)(?=[A-Z0-9`"'(\[*<_])/g
  let m
  while ((m = re.exec(masked))) {
    const end = m.index + 1
    out.push([start, end])
    start = m.index + m[0].length
  }
  out.push([start, masked.length])
  return out
    .map(([a, b]) => ({ a, b, t: text.slice(a, b).trim() }))
    .filter((s) => s.t.length > 0)
}

const TAG_ATTR = /([A-Za-z_][\w-]*)=(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\}|\{"([^"]*)"\}|\{'([^']*)'\})/g

export function attributeValues(line) {
  const out = []
  if (!/<[A-Za-z]/.test(line)) return out
  let m
  const re = new RegExp(TAG_ATTR.source, 'g')
  while ((m = re.exec(line))) {
    const key = m[1]
    const val = m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? ''
    if (ATTR_NEVER.has(key)) continue
    const words = val.trim().split(/\s+/).filter(Boolean).length
    if (ATTR_ALWAYS.has(key) ? val.trim().length > 0 : words >= 3 || val.length >= 12) {
      out.push({ key, val })
    }
  }
  return out
}

// Text content of a line once JSX tags (with their attributes) are removed.
export function textOutsideTags(line) {
  return line
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    .replace(/<\/?[A-Za-z][^>]*$/g, ' ')
    .replace(/^[^<]*>\s*$/g, (m) => (/=/.test(m) ? ' ' : m))
    .replace(/\s+/g, ' ')
    .trim()
}

function isFence(line) {
  return /^\s*(```|~~~)/.test(line)
}

export function parseMdx(file, source, opts = {}) {
  const attributes = opts.attributes !== false
  const lines = source.split('\n')
  const records = []
  const covered = new Set() // lines that carry text and are outside fences and front matter
  const textLines = new Set()
  const push = (line, endLine, kind, text) => {
    text = text.replace(/\s+/g, ' ').trim()
    if (!text) return
    records.push({ file, line, endLine, kind, text })
  }

  let i = 0
  let inFront = false
  if (lines[0]?.trim() === '---') {
    inFront = true
    let j = 1
    while (j < lines.length && lines[j].trim() !== '---') {
      const m = lines[j].match(/^(title|description|sidebarTitle):\s*(.*)$/)
      if (m) push(j + 1, j + 1, 'front-matter', stripQuotes(m[2]))
      j++
    }
    i = j + 1
  }

  let inFence = false
  let para = [] // {text, line}
  const flushPara = () => {
    if (!para.length) return
    const joined = para.map((p) => p.text).join(' ')
    const lineAt = new Array(joined.length + 1)
    let off = 0
    para.forEach((p, idx) => {
      for (let k = 0; k <= p.text.length; k++) lineAt[off + k] = p.line
      off += p.text.length + 1
      if (idx < para.length - 1) lineAt[off - 1] = p.line
    })
    for (const s of splitSentences(joined)) {
      const startLine = lineAt[Math.min(s.a, lineAt.length - 1)] ?? para[0].line
      const endLine = lineAt[Math.min(s.b - 1, lineAt.length - 1)] ?? startLine
      push(startLine, endLine, 'sentence', s.t)
    }
    para = []
  }

  let listItem = null // {text, line, endLine}
  const flushList = () => {
    if (!listItem) return
    push(listItem.line, listItem.endLine, 'list-item', listItem.text)
    listItem = null
  }

  for (; i < lines.length; i++) {
    const raw = lines[i]
    const n = i + 1
    if (isFence(raw)) {
      flushPara()
      flushList()
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const line = raw.trimEnd()
    if (!line.trim()) {
      flushPara()
      flushList()
      continue
    }

    // JSX attribute values on any line (before tags are stripped).
    if (attributes) {
      for (const a of attributeValues(line)) push(n, n, `attr:${a.key}`, a.val)
    }
    // A line that has attributes counts as text-bearing even if the attribute was too short;
    // such lines are reported as structural by the coverage pass, not as uncovered.

    // Table rows
    if (/^\s*\|/.test(line)) {
      flushPara()
      flushList()
      if (/^\s*\|[\s:|-]+\|?\s*$/.test(line)) continue // separator
      textLines.add(n)
      push(n, n, 'table-row', line.replace(/^\s*\||\|\s*$/g, '').replace(/\s*\|\s*/g, ' | '))
      continue
    }
    // Headings
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/)
    if (h) {
      flushPara()
      flushList()
      textLines.add(n)
      push(n, n, 'heading', h[2])
      continue
    }
    // List items
    const li = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/)
    if (li) {
      flushPara()
      flushList()
      textLines.add(n)
      const t = textOutsideTags(li[1])
      listItem = { text: t, line: n, endLine: n }
      continue
    }
    const t = textOutsideTags(line)
    if (!t) {
      // tag-only line: structural unless it carried attribute text (already recorded)
      flushPara()
      continue
    }
    textLines.add(n)
    if (listItem && /^\s{2,}/.test(raw)) {
      listItem.text += ' ' + t
      listItem.endLine = n
      continue
    }
    flushList()
    // A tag that opens and closes on the line with text between: treat as its own paragraph piece
    para.push({ text: t, line: n })
  }
  flushPara()
  flushList()

  // Test switch (A1.8 line-coverage bite): drop one record, then compute coverage from what is left.
  const kept = opts.dropText ? records.filter((r) => r.text !== opts.dropText) : records
  for (const r of kept) for (let l = r.line; l <= r.endLine; l++) covered.add(l)
  return { records: kept, textLines, covered }
}

function* walk(dir, root) {
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules' || name === 'scripts' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p, root)
    else if (name.endsWith('.mdx')) yield p
  }
}

function jsonDescriptions(file, source) {
  const out = []
  source.split('\n').forEach((line, i) => {
    const m = line.match(/"(description|title|label|tagline|name|subtitle)"\s*:\s*"((?:[^"\\]|\\.)*)"/)
    if (m && m[2].split(/\s+/).length >= 3) out.push({ file, line: i + 1, endLine: i + 1, kind: 'json-string', text: m[2] })
  })
  return out
}

function jsStrings(file, source) {
  const out = []
  const re = /(`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g
  source.split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
    let m
    while ((m = re.exec(line))) {
      const s = m[1].slice(1, -1)
      if (s.trim().split(/\s+/).filter(Boolean).length >= 3 && /[A-Za-z]{3}/.test(s) && !/^[\w./:#-]+$/.test(s))
        out.push({ file, line: i + 1, endLine: i + 1, kind: 'js-string', text: s })
    }
  })
  return out
}

export function sweep(root, opts = {}) {
  const records = []
  const coverage = [] // {file, line, text} for uncovered
  const structural = { n: 0 }
  let pages = 0
  let textLineCount = 0
  const files = [...walk(root, root)].map((p) => relative(root, p).split(sep).join('/'))
  for (const f of files) {
    pages++
    const src = readFileSync(join(root, f), 'utf8')
    const { records: rs, textLines, covered } = parseMdx(f, src, opts)
    records.push(...rs)
    textLineCount += textLines.size
    for (const l of [...textLines].sort((a, b) => a - b)) {
      if (!covered.has(l)) coverage.push({ file: f, line: l, text: src.split('\n')[l - 1].trim().slice(0, 120) })
    }
  }
  const extra = []
  const readme = join(root, 'README.md')
  if (existsSync(readme) && !opts.skipExtras) {
    const { records: rs } = parseMdx('README.md', readFileSync(readme, 'utf8'), opts)
    extra.push(...rs)
  }
  const dj = join(root, 'docs.json')
  if (existsSync(dj) && !opts.skipExtras) extra.push(...jsonDescriptions('docs.json', readFileSync(dj, 'utf8')))
  const aj = join(root, 'assistant.js')
  if (existsSync(aj) && !opts.skipExtras) extra.push(...jsStrings('assistant.js', readFileSync(aj, 'utf8')))
  records.push(...extra)
  let out = records.map((r, idx) => ({ id: idx + 1, ...r, hint: hintFor(r.text, opts) }))
  if (opts.filter === 'claim-shaped') {
    out = out.filter((r) => r.hint === 'claim-shaped').map((r, idx) => ({ ...r, id: idx + 1 }))
  } else if (opts.filter === 'legacy') {
    out = out.filter((r) => LEGACY_FILTER.test(r.text)).map((r, idx) => ({ ...r, id: idx + 1 }))
  }
  return { records: out, uncovered: coverage, pages, textLineCount, structural }
}

function main() {
  const argv = process.argv.slice(2)
  const get = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d)
  const root = get('--root', process.cwd())
  const format = get('--format', 'summary')
  const outFile = get('--out')
  const opts = { filter: get('--filter'), attributes: !argv.includes('--no-attributes'), dropText: get('--drop-record') }
  const res = sweep(root, opts)
  const claim = res.records.filter((r) => r.hint === 'claim-shaped').length
  let body = ''
  if (format === 'jsonl') body = res.records.map((r) => JSON.stringify(r)).join('\n') + '\n'
  else if (format === 'tsv')
    body = res.records.map((r) => [r.id, `${r.file}:${r.line}`, r.kind, r.hint, r.text].join('\t')).join('\n') + '\n'
  if (outFile) writeFileSync(outFile, body)
  else if (body) process.stdout.write(body)
  const summary = `pages=${res.pages} records(N)=${res.records.length} claim-shaped=${claim} plain=${res.records.length - claim} text-lines=${res.textLineCount} uncovered-lines=${res.uncovered.length}`
  console.error(summary)
  if (argv.includes('--coverage')) {
    for (const u of res.uncovered) console.error(`UNCOVERED ${u.file}:${u.line}: ${u.text}`)
    if (res.uncovered.length) process.exit(1)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
