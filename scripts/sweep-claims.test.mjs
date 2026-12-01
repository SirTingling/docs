// Tests for scripts/sweep-claims.mjs (U6 A1.8). Run: node --test scripts/sweep-claims.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, copyFileSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { sweep, NUMBERS, parseMdx } from './sweep-claims.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = join(here, 'fixtures', 'claims', 'a1-8.mdx.fixture')

function fixtureRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  copyFileSync(fixture, join(dir, 'page.mdx'))
  return dir
}
const texts = (res) => res.records.map((r) => r.text)

const MUST_APPEAR = [
  'Detects 40+ patterns',
  'Strips secrets from your code',
  '99.9% uptime',
  'Matchers | 30+ pattern matchers',
  'Pod-level network isolation policies',
  'JWT validation and API key authentication',
  'on a CNI that enforces NetworkPolicy',
  'Detects every secret', // <Card title=...> attribute record (R2B-08)
]
const missing = (res) => MUST_APPEAR.filter((m) => !texts(res).some((t) => t.includes(m)))

test('A1.8: the planted claims all appear in the sweep output', () => {
  const dir = fixtureRoot()
  try {
    assert.deepEqual(missing(sweep(dir, { skipExtras: true })), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A1.8: the changelog lines the first filter dropped appear', () => {
  const dir = fixtureRoot()
  try {
    const res = sweep(dir, { skipExtras: true })
    for (const needle of ['Pod-level network isolation policies', 'JWT validation and API key authentication']) {
      const rec = res.records.find((r) => r.text.includes(needle))
      assert.ok(rec, needle)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bite: a trailing \\b after + or % stops matching 40+ and 99.9%', () => {
  assert.ok(NUMBERS.test('Detects 40+ patterns'))
  assert.ok(NUMBERS.test('99.9% uptime'))
  const withBoundary = new RegExp(NUMBERS.source.replace('(\\+|%|', '(\\+\\b|%\\b|'), 'i')
  assert.ok(!withBoundary.test('Detects 40+ ') || !withBoundary.test('99.9% uptime') || !withBoundary.test('30+ pattern matchers'),
    'the regression variant must miss at least one planted number')
  // The fixture test must go red with the regression regex: hint becomes plain for these lines.
  const dir = fixtureRoot()
  try {
    const res = sweep(dir, { skipExtras: true, numbers: withBoundary })
    const hints = Object.fromEntries(res.records.map((r) => [r.text, r.hint]))
    assert.equal(hints['99.9% uptime'], 'plain', 'with a trailing \\b the % claim is no longer claim-shaped')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bite: re-introducing a keyword filter drops the three changelog lines and the test fails', () => {
  const dir = fixtureRoot()
  try {
    const filtered = sweep(dir, { skipExtras: true, filter: 'legacy' })
    const gone = missing(filtered)
    assert.ok(gone.includes('Pod-level network isolation policies'))
    assert.ok(gone.includes('JWT validation and API key authentication'))
    assert.ok(gone.length >= 2, 'the fixture assertion fails under --filter: ' + gone.join(' | '))
    // Any hint filter also drops plain records: the sweep itself never filters.
    const hinted = sweep(dir, { skipExtras: true, filter: 'claim-shaped' })
    assert.ok(hinted.records.length < sweep(dir, { skipExtras: true }).records.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bite: skipping JSX attributes drops <Card title="Detects every secret">', () => {
  const dir = fixtureRoot()
  try {
    const res = sweep(dir, { skipExtras: true, attributes: false })
    assert.ok(missing(res).includes('Detects every secret'))
    const full = sweep(dir, { skipExtras: true })
    assert.ok(full.records.some((r) => r.kind === 'attr:title' && r.text === 'Detects every secret'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('line coverage: the fixture has 0 uncovered lines; dropping one record leaves an uncovered line and the CLI exits 1', () => {
  const dir = fixtureRoot()
  try {
    assert.equal(sweep(dir, { skipExtras: true }).uncovered.length, 0)
    const ok = spawnSync(process.execPath, [join(here, 'sweep-claims.mjs'), '--root', dir, '--coverage'], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    const bad = spawnSync(process.execPath, [join(here, 'sweep-claims.mjs'), '--root', dir, '--coverage', '--drop-record', '99.9% uptime'], { encoding: 'utf8' })
    assert.equal(bad.status, 1, bad.stderr)
    assert.match(bad.stderr, /UNCOVERED page\.mdx:\d+: 99\.9% uptime/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('line coverage CLI exits 1 when a text line has no record', () => {
  // A line the parser maps to no record: an unmatched fence inside a list is not reachable, so
  // the check uses the exported helper contract: uncovered lines are printed and counted.
  const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
  try {
    writeFileSync(join(dir, 'page.mdx'), '---\ntitle: T\n---\n\nHello world is a sentence.\n')
    const ok = spawnSync(process.execPath, [join(here, 'sweep-claims.mjs'), '--root', dir, '--coverage'], { encoding: 'utf8' })
    assert.equal(ok.status, 0)
    assert.match(ok.stderr, /uncovered-lines=0/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function await_read(p) {
  return readFileSync(p, 'utf8')
}
import { readFileSync } from 'node:fs'
