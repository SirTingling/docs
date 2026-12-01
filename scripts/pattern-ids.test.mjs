// A1.3: patterns/supported.mdx must list exactly the detector's pattern ids (snapshot in
// scripts/detector-pattern-ids.txt, taken from patterns.rs at a named aegis sha).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const snapshot = (src) => src.split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim())
export const pageIds = (src) => [...src.matchAll(/^\| `([A-Za-z0-9-]+)` \|/gm)].map((m) => m[1])
const ids = snapshot(readFileSync(join(root, 'scripts', 'detector-pattern-ids.txt'), 'utf8'))
const page = readFileSync(join(root, 'patterns', 'supported.mdx'), 'utf8')

test('A1.3: the snapshot holds 29 ids at the pinned aegis sha', () => {
  assert.equal(ids.length, 29)
  assert.equal(new Set(ids).size, 29)
})

test('A1.3: supported.mdx lists every detector pattern id and no other', () => {
  const doc = new Set(pageIds(page))
  const missing = ids.filter((i) => !doc.has(i))
  const extra = [...doc].filter((i) => !ids.includes(i))
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] })
})

test('A1.3 bite: delete one row from the page and the comparison fails', () => {
  const victim = ids[0]
  const mutated = page.split('\n').filter((l) => !l.startsWith(`| \`${victim}\``)).join('\n')
  const doc = new Set(pageIds(mutated))
  assert.ok(ids.some((i) => !doc.has(i)), 'a deleted row must show up as missing')
})
