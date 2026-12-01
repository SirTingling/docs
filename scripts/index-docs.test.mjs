// A1.4: stale-id diff and sweep, against a fixture two-commit repo and a local stub of the
// Cloudflare API (no credentials, no network). Run: node --test scripts/index-docs.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawn } from 'node:child_process'
import http from 'node:http'
import { buildChunks, historicIds, staleIds, deleteByIds } from './index-lib.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SITE = 'https://docs.example.test'
const git = (cwd) => (args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const PAGE = (claim) => `---\ntitle: Sentinel\n---\n\n# Sentinel\n\n## What it does\n\n${claim} This sentence pads the section past the forty character stub floor.\n\n## Stable section\n\nThis section never changes between the two commits and is long enough to be indexed.\n`

function fixtureRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'idx-'))
  const g = git(dir)
  g(['init', '-q', '-b', 'main'])
  g(['config', 'user.email', 't@example.test'])
  g(['config', 'user.name', 'T'])
  mkdirSync(join(dir, 'concepts'))
  writeFileSync(join(dir, 'concepts', 'sentinel.mdx'), PAGE('Sentinel finds NoSQL injection.'))
  g(['add', '-A']); g(['commit', '-q', '-m', 'one'])
  const oldIds = [...historicIds(g, SITE)]
  writeFileSync(join(dir, 'concepts', 'sentinel.mdx'), PAGE('Sentinel finds SQL injection patterns.'))
  g(['add', '-A']); g(['commit', '-q', '-m', 'two'])
  return { dir, g, oldIds }
}

test('A1.4: stale ids equal old minus new, and an unchanged page yields an empty diff', async () => {
  const { dir, oldIds } = fixtureRepo()
  try {
    const { chunks } = await buildChunks(dir, SITE)
    const current = chunks.map((c) => c.id)
    const stale = staleIds(oldIds, current)
    assert.deepEqual(stale, oldIds.filter((i) => !current.includes(i)).sort())
    assert.equal(stale.length, 1, 'only the edited section leaves an id behind (the stable section keeps its id)')
    assert.deepEqual(staleIds(current, current), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('A1.4: the history fallback sees ids from every commit', () => {
  const { dir, g } = fixtureRepo()
  try {
    assert.ok(historicIds(g, SITE).size >= 3)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

function stub(initial) {
  const state = { ids: new Set(initial), upserts: 0, deletes: [], lists: 0, embeds: 0 }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const send = (obj) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)) }
      if (req.url.includes('/vectorize/v2/indexes/') && req.url.includes('/list')) { state.lists++; return send({ success: true, result: { vectors: [...state.ids].map((id) => ({ id })), isTruncated: false } }) }
      if (req.url.endsWith('/upsert')) { state.upserts += body.split('\n').filter(Boolean).length; for (const l of body.split('\n').filter(Boolean)) state.ids.add(JSON.parse(l).id); return send({ success: true }) }
      if (req.url.endsWith('/delete_by_ids')) { const ids = JSON.parse(body).ids; state.deletes.push(...ids); for (const i of ids) state.ids.delete(i); return send({ success: true }) }
      if (req.url.includes('/ai/run/')) { state.embeds++; const n = JSON.parse(body).text.length; return send({ success: true, result: { data: Array.from({ length: n }, () => [0, 0, 0]) } }) }
      res.statusCode = 404; send({ success: false })
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, base: `http://127.0.0.1:${server.address().port}` })))
}

const runCli = (dir, base, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [join(here, 'index-docs.mjs'), ...args], { env: { ...process.env, DOCS_ROOT: dir, SITE_BASE: SITE, CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'test-token', CF_API_BASE: base, VECTORIZE_INDEX: 'idx' } })
  let out = ''
  p.stdout.on('data', (c) => (out += c)); p.stderr.on('data', (c) => (out += c))
  p.on('close', (code) => resolve({ code, out }))
})

test('A1.4: --dry-run prints the stale ids and writes nothing (zero upserts, zero deletes)', async () => {
  const { dir, oldIds } = fixtureRepo()
  const { server, state, base } = await stub(oldIds)
  try {
    const r = await runCli(dir, base, ['--dry-run'])
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /to-delete=1/)
    assert.equal(state.upserts, 0); assert.equal(state.deletes.length, 0); assert.equal(state.embeds, 0)
    assert.equal((r.out.match(/^stale /gm) ?? []).length, 1)
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('A1.4: --sweep deletes exactly the diff, and a re-run finds none', async () => {
  const { dir, oldIds } = fixtureRepo()
  const { server, state, base } = await stub(oldIds)
  try {
    const { chunks } = await buildChunks(dir, SITE)
    const expected = staleIds(oldIds, chunks.map((c) => c.id))
    const first = await runCli(dir, base, ['--sweep'])
    assert.equal(first.code, 0, first.out)
    assert.deepEqual([...state.deletes].sort(), expected)
    const again = await runCli(dir, base, ['--dry-run'])
    assert.match(again.out, /to-delete=0/)
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('A1.4: a push run (no flag) never deletes', async () => {
  const { dir, oldIds } = fixtureRepo()
  const { server, state, base } = await stub(oldIds)
  try {
    const r = await runCli(dir, base, [])
    assert.equal(r.code, 0, r.out)
    assert.equal(state.deletes.length, 0)
    assert.ok(state.upserts > 0)
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('A1.4 bite: skipping the diff (deleting every indexed id) makes the assertion fail', async () => {
  const { dir, oldIds } = fixtureRepo()
  const { server, state, base } = await stub(oldIds)
  try {
    const { chunks } = await buildChunks(dir, SITE)
    const expected = staleIds(oldIds, chunks.map((c) => c.id))
    await deleteByIds({ fetchFn: fetch, cfBase: `${base}/accounts/acct`, headers: {}, index: 'idx' }, oldIds, 100)
    assert.notDeepEqual([...state.deletes].sort(), expected, 'deleting without the diff removes live ids, so the exact-diff assertion fails')
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }) }
})
