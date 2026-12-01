#!/usr/bin/env node
/**
 * Walk every .mdx file under the docs root, chunk by heading, embed each
 * chunk with Cloudflare Workers AI (@cf/baai/bge-base-en-v1.5 → 768-dim),
 * and upsert into the takumo-docs-index Vectorize index.
 *
 * Used by .github/workflows/index-docs.yml on every push to main, and from
 * an operator's laptop:
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
 *     node scripts/index-docs.mjs
 *
 * The token needs:
 *   - Account → Workers AI → Read
 *   - Account → Vectorize → Edit
 *
 * Implementation notes (the boring but real choices):
 *
 * - Chunking is dumb-on-purpose: split on `## ` headings (with `# ` as a
 *   fallback for one-section pages), strip frontmatter and link/image
 *   syntax. Each chunk carries its title + section + URL as metadata so the
 *   assistant can render `[1]` citations into clickable deep-links.
 *
 * - Index name `takumo-docs-index` is hard-coded — same as in the Worker's
 *   wrangler.toml binding. Change in both places if you rename.
 *
 * - We upsert by content-hash IDs. A re-run with unchanged content is a
 *   no-op (same id, same vector → idempotent). When a page changes, the old
 *   chunks linger in the index, so a workflow_dispatch run can sweep them:
 *   `--dry-run` prints the stale-id diff and writes nothing; `--sweep` deletes it
 *   after the upsert (U6 D7). A push to main never passes either flag.
 */

import { execFileSync } from 'node:child_process'
import { buildChunks, listIndexedIds, historicIds, staleIds, deleteByIds } from './index-lib.mjs'

const DOCS_ROOT = process.env.DOCS_ROOT ?? '.'
const SITE_BASE = (process.env.SITE_BASE ?? 'https://docs.takumo.io').replace(/\/$/, '')
const INDEX_NAME = process.env.VECTORIZE_INDEX ?? 'takumo-docs-index'
const EMBED_MODEL = '@cf/baai/bge-base-en-v1.5'
const BATCH = 32 // embed up to N chunks per API call; Vectorize upsert batches of 1000

const accountId = required('CLOUDFLARE_ACCOUNT_ID')
const apiToken = required('CLOUDFLARE_API_TOKEN')

const cfBase = `${(process.env.CF_API_BASE ?? 'https://api.cloudflare.com/client/v4').replace(/\/$/, '')}/accounts/${accountId}` // CF_API_BASE exists for the local stub in scripts/index-docs.test.mjs
const cfHeaders = {
    Authorization: `Bearer ${apiToken}`,
    'Content-Type': 'application/json',
}

// ─── Walk + chunk ─────────────────────────────────────────────────────────

const { paths: mdxPaths, chunks } = await buildChunks(DOCS_ROOT, SITE_BASE)
console.log(`[index-docs] discovered ${mdxPaths.length} .mdx files`)
console.log(`[index-docs] produced ${chunks.length} chunks (incl. synthetic Qs)`)

if (chunks.length === 0) {
    console.error('[index-docs] no chunks; refusing to upsert')
    process.exit(1)
}

// ─── Stale-id diff (U6 D7) ─────────────────────────────────────────────────
// Body ids are sha1(url#section::text), so an edit leaves the old id behind. --dry-run prints the
// diff (indexed minus current) and writes nothing; --sweep deletes it after the upsert, in
// batches of 100. A push to main runs neither flag, so no unattended delete ever runs.

const DRY_RUN = process.argv.includes('--dry-run')
const SWEEP = process.argv.includes('--sweep')

if (DRY_RUN) {
    const indexed = await listIndexedIds({ fetchFn: fetch, cfBase, headers: cfHeaders, index: INDEX_NAME })
    let source = 'list endpoint'
    let indexedIds = indexed
    if (indexedIds === null) {
        source = 'git history (list endpoint unavailable)'
        indexedIds = [...historicIds((args) => execFileSync('git', args, { cwd: DOCS_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), SITE_BASE)]
    }
    const stale = staleIds(indexedIds, chunks.map((c) => c.id))
    console.log(`[index-docs] dry run: current=${chunks.length} indexed=${indexedIds.length} (from ${source}) to-delete=${stale.length}`)
    for (const id of stale) console.log(`stale ${id}`)
    console.log('[index-docs] dry run wrote nothing')
    process.exit(0)
}

// ─── Embed + upsert ────────────────────────────────────────────────────────

let upserted = 0
for (let i = 0; i < chunks.length; i += BATCH) {
    const slice = chunks.slice(i, i + BATCH)
    // For body chunks: prepend the page title + section to the text we
    // embed so the vector captures "Creating a Token" semantics even when
    // the body is bare imperative steps. Metadata.text stays clean (no
    // prefix) so the citation context the Worker shows Claude reads like
    // docs prose.
    // For question chunks: embed the synthetic question alone.
    const vectors = await embedBatch(
        slice.map((c) => {
            if (c.kind === 'question') return c.embedText
            const heading = c.section ? `${c.title} — ${c.section}` : c.title
            return `${heading}\n\n${c.text}`
        }),
    )
    const payload = slice
        .map((c, j) => ({
            id: c.id,
            values: vectors[j],
            metadata: {
                title: c.title,
                section: c.section ?? '',
                url: c.url,
                // We store the raw text in metadata so the Worker can
                // surface it as the citation context without a second
                // round-trip. Vectorize allows up to 10kB per metadata
                // record; we already clip in `sanitize`.
                text: c.text,
            },
        }))
        .map((v) => JSON.stringify(v))
        .join('\n')
    await upsert(payload)
    upserted += slice.length
    console.log(`[index-docs] upserted ${upserted}/${chunks.length}`)
}

console.log(`[index-docs] done. ${upserted} vectors live in ${INDEX_NAME}.`)

if (SWEEP) {
    const indexedIds = await listIndexedIds({ fetchFn: fetch, cfBase, headers: cfHeaders, index: INDEX_NAME })
    if (indexedIds === null) {
        console.error('[index-docs] sweep needs the list endpoint; run --dry-run for the git history fallback and read the diff first')
        process.exit(1)
    }
    const stale = staleIds(indexedIds, chunks.map((c) => c.id))
    const deleted = await deleteByIds({ fetchFn: fetch, cfBase, headers: cfHeaders, index: INDEX_NAME }, stale, 100)
    console.log(`[index-docs] sweep: deleted ${deleted} stale ids`)
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function required(name) {
    const v = process.env[name]
    if (!v) {
        console.error(`[index-docs] missing required env var ${name}`)
        process.exit(2)
    }
    return v
}

async function embedBatch(texts) {
    const r = await fetch(`${cfBase}/ai/run/${EMBED_MODEL}`, {
        method: 'POST',
        headers: cfHeaders,
        body: JSON.stringify({ text: texts }),
    })
    if (!r.ok) {
        const body = await r.text()
        throw new Error(`embed ${r.status}: ${body.slice(0, 200)}`)
    }
    const json = await r.json()
    if (!json.success) {
        throw new Error(`embed error: ${JSON.stringify(json.errors)}`)
    }
    return json.result.data
}

async function upsert(ndjson) {
    const r = await fetch(`${cfBase}/vectorize/v2/indexes/${INDEX_NAME}/upsert`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/x-ndjson',
        },
        body: ndjson,
    })
    if (!r.ok) {
        const body = await r.text()
        throw new Error(`upsert ${r.status}: ${body.slice(0, 200)}`)
    }
    const json = await r.json()
    if (!json.success) {
        throw new Error(`upsert error: ${JSON.stringify(json.errors)}`)
    }
}
