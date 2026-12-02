// The real-tree check (U6 A1.2): red on today's text, green once the ledger edits land.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

test('A1.2: check-claims.mjs passes on the docs tree', () => {
  const r = spawnSync(process.execPath, [join(here, 'check-claims.mjs')], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr.split('\n').slice(0, 12).join('\n'))
})

test('A1.1: the sweep line-coverage pass reports 0 uncovered lines on the docs tree', () => {
  const r = spawnSync(process.execPath, [join(here, 'sweep-claims.mjs'), '--coverage'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr.split('\n').slice(0, 12).join('\n'))
})
