// Tests for scripts/check-claims.mjs (U6 A1.2, A1.10). Run: node --test scripts/check-claims.test.mjs
// The real-tree run (exit 1 today, exit 0 after the edits) is the claims.yml workflow step, not a unit test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { checkText, loadRules } from './check-claims.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const rulesFile = join(here, 'claims-rules.json')
const { rules } = loadRules(rulesFile)
const hitsFor = (text, r = rules) => checkText('p.mdx', text, r, r.allow ?? [])
const rulesWithout = (...ids) => ({ ...rules, rules: rules.rules.filter((r) => !ids.includes(r.id)) })

test('A1.2 bite: a planted NoSQL injection claim fails; the MongoDB connection URI row passes', () => {
  assert.ok(hitsFor('Sentinel finds NoSQL injection.').some((h) => h.rule === 'nosql-injection'))
  assert.equal(hitsFor('| MongoDB Connection URI | `mongodb://` | Detected |').length, 0)
})

test('A1.2: the other deny phrases fail', () => {
  for (const [rule, text] of [
    ['license-incompatible', 'Flag license-incompatible dependencies'],
    ['known-open-source', 'Identify code that matches known open source'],
    ['all-secrets', 'Takumo finds every secret'],
    ['gaps', 'Four layers, zero gaps'],
    ['gaps', 'A zero-knowledge design'],
    ['numeric-claim', 'Detects 30+ patterns'],
    ['numeric-claim', 'Uptime of 99.9%'],
    ['pii', 'Shield tokenizes PII and secrets'],
    ['dash-connector', 'Secrets stay local — always'],
  ]) assert.ok(hitsFor(text).some((h) => h.rule === rule), `${rule}: ${text}`)
})

test('A1.2: never needs "detected" within 6 words', () => {
  assert.ok(hitsFor('Real values never leave your machine.').some((h) => h.rule === 'never-without-detected'))
  assert.equal(hitsFor('Detected secrets never leave your machine.').length, 0)
})

test('A1.10: the verb rule fails the three planted phrases and passes the detected form', () => {
  for (const t of ['Tokenizes secrets in your code', 'Strips secrets from the request', 'Secrets are tokenized'])
    assert.ok(hitsFor(t).length >= 1, t)
  assert.equal(hitsFor('Tokenizes detected secrets').length, 0)
})

test('A1.10 bite: delete the verb rule and the fixture run goes green where it must be red', () => {
  const noVerb = rulesWithout('verb-active', 'verb-passive')
  for (const t of ['Tokenizes secrets in your code', 'Strips secrets from the request', 'Secrets are tokenized'])
    assert.equal(hitsFor(t, noVerb).length, 0, 'without the rule the phrase passes: ' + t)
})

test('code fences are not scanned', () => {
  assert.equal(hitsFor('```\nNoSQL injection 99.9%\n```').length, 0)
})

test('an allow entry exempts one exact line with a reason, not a pattern', () => {
  const allow = [{ file: 'p.mdx', text: 'Rate limit 100+ requests', reason: 'a measured limit' }]
  const r = { ...rules, allow }
  assert.equal(hitsFor('Rate limit 100+ requests', r).length, 0)
  assert.equal(hitsFor('Rate limit 200+ requests', r).length, 1)
})

test('the committed rules file matches claims-rules.sha256, and a changed byte is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-'))
  try {
    copyFileSync(rulesFile, join(dir, 'claims-rules.json'))
    copyFileSync(join(here, 'claims-rules.sha256'), join(dir, 'claims-rules.sha256'))
    writeFileSync(join(dir, 'page.mdx'), '# Hello\n\nA plain sentence.\n')
    const ok = spawnSync(process.execPath, [join(here, 'check-claims.mjs'), '--root', dir, '--rules', join(dir, 'claims-rules.json')], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    writeFileSync(join(dir, 'claims-rules.json'), readFileSync(rulesFile, 'utf8').replace('"version": 1', '"version": 2'))
    const bad = spawnSync(process.execPath, [join(here, 'check-claims.mjs'), '--root', dir, '--rules', join(dir, 'claims-rules.json')], { encoding: 'utf8' })
    assert.equal(bad.status, 1)
    assert.match(bad.stderr, /does not match claims-rules\.sha256/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the CLI exits 1 with file:line on a planted page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-'))
  try {
    writeFileSync(join(dir, 'page.mdx'), '# T\n\nSentinel finds NoSQL injection.\n')
    const r = spawnSync(process.execPath, [join(here, 'check-claims.mjs'), '--root', dir, '--rules', rulesFile], { encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /page\.mdx:3: nosql-injection/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
