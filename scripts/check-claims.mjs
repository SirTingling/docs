#!/usr/bin/env node
// Public-wording lint (TAK-150, U6 P1.2). Reads scripts/claims-rules.json and fails (exit 1)
// when a docs page matches a deny rule, printing `file:line: rule: text`. Lines inside code
// fences are not scanned. An allow entry exempts one exact `file` plus trimmed line `text`,
// with a reason; it never exempts by pattern.
//
// Usage: node scripts/check-claims.mjs [--root DIR] [--rules FILE] [--print-sha] [--list]
//   --print-sha  prints the sha256 of the rules file (the vendored copies must equal it)
//   --list       prints every hit with its rule (default prints the same, plus a summary)
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, sep, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

export function loadRules(file) {
  const raw = readFileSync(file, 'utf8')
  return { rules: JSON.parse(raw), sha: createHash('sha256').update(raw).digest('hex') }
}

function* walk(dir, skipDirs) {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || skipDirs.includes(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p, skipDirs)
    else if (name.endsWith('.mdx')) yield p
  }
}

const wordsAround = (line, index, length, n) => {
  const before = line.slice(0, index).split(/\s+/).filter(Boolean).slice(-n)
  const after = line.slice(index + length).split(/\s+/).filter(Boolean).slice(0, n)
  return [...before, line.slice(index, index + length), ...after].join(' ')
}

export function checkText(file, source, rules, allow) {
  const hits = []
  const lines = source.split('\n')
  let inFence = false
  let lastHeading = -100
  const compiled = rules.rules.map((r) => ({ ...r, re: new RegExp(r.pattern, r.flags ?? ''), hre: r.heading ? new RegExp(r.heading, 'i') : null, req: r.require ? new RegExp(r.require, 'i') : null }))
  lines.forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    const n = i + 1
    const text = raw.trim()
    if (!text) return
    if (/^#{1,6}\s/.test(text)) lastHeading = n
    for (const r of compiled) {
      if (r.hre && r.hre.test(text)) continue
      const m = r.re.exec(raw)
      if (!m) continue
      if (r.kind === 'without-nearby' && r.req.test(wordsAround(raw, m.index, m[0].length, r.words))) continue
      if (r.kind === 'near-heading') {
        let near = false
        for (let k = Math.max(0, i - r.lines); k < i; k++) if (r.hre.test(lines[k].trim())) near = true
        if (!near) continue
      }
      hits.push({ file, line: n, rule: r.id, text: text.slice(0, 160) })
    }
  })
  return hits.filter((h) => !allow.some((a) => a.file === h.file && a.text === lines[h.line - 1].trim() && (!a.rule || a.rule === h.rule)))
}

export function checkTree(root, rulesFile) {
  const { rules, sha } = loadRules(rulesFile)
  const skip = rules.scan?.skipDirs ?? []
  const files = [...walk(root, skip)].map((p) => relative(root, p).split(sep).join('/'))
  for (const extra of rules.scan?.extra ?? []) if (existsSync(join(root, extra))) files.push(extra)
  const allow = rules.allow ?? []
  const hits = []
  for (const f of files) hits.push(...checkText(f, readFileSync(join(root, f), 'utf8'), rules, allow))
  return { hits, sha, files: files.length }
}

function main() {
  const argv = process.argv.slice(2)
  const get = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d)
  const root = get('--root', join(here, '..'))
  const rulesFile = get('--rules', join(here, 'claims-rules.json'))
  if (argv.includes('--print-sha')) {
    console.log(loadRules(rulesFile).sha)
    return
  }
  const shaFile = join(dirname(rulesFile), 'claims-rules.sha256')
  const { hits, sha, files } = checkTree(root, rulesFile)
  const problems = []
  if (existsSync(shaFile) && readFileSync(shaFile, 'utf8').trim().split(/\s+/)[0] !== sha) problems.push('claims-rules.json does not match claims-rules.sha256')
  for (const h of hits) console.error(`${h.file}:${h.line}: ${h.rule}: ${h.text}`)
  for (const p of problems) console.error(p)
  console.error(`check-claims: ${files} files, ${hits.length} hits, ${problems.length} problems`)
  if (hits.length || problems.length) process.exit(1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
