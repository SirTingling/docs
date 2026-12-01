/**
 * Chunking and Vectorize id helpers for scripts/index-docs.mjs (U6 D7, P1.4).
 * The chunker is the one index-docs.mjs always used, moved here unchanged so a dry run and a
 * test can build the same ids without credentials. Nothing in this file reads the environment.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'

// Gerund to infinitive mapping. Covers verbs that appear in our H2 section names; everything
// else falls through to no synthetic question.
const VERB_MAP = {
    creating: 'create',
    using: 'use',
    installing: 'install',
    configuring: 'configure',
    deploying: 'deploy',
    building: 'build',
    managing: 'manage',
    adding: 'add',
    removing: 'remove',
    revoking: 'revoke',
    rotating: 'rotate',
    updating: 'update',
    upgrading: 'upgrade',
    generating: 'generate',
    issuing: 'issue',
    setting: 'set',
    enabling: 'enable',
    disabling: 'disable',
    connecting: 'connect',
    integrating: 'integrate',
    migrating: 'migrate',
    deleting: 'delete',
    sending: 'send',
    handling: 'handle',
    publishing: 'publish',
    starting: 'start',
    running: 'run',
    customizing: 'customize',
    scanning: 'scan',
    monitoring: 'monitor',
    debugging: 'debug',
    testing: 'test',
}

export async function listMdx(root) {
    const out = []
    async function walk(dir) {
        let entries
        try {
            entries = await readdir(dir, { withFileTypes: true })
        } catch {
            return
        }
        for (const e of entries) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue
            const full = join(dir, e.name)
            if (e.isDirectory()) await walk(full)
            else if (e.isFile() && e.name.endsWith('.mdx')) out.push(full)
        }
    }
    await walk(root)
    return out
}

export function mdxPathToUrl(p, docsRoot, siteBase) {
    let rel = relative(docsRoot, p).split(sep).join('/')
    rel = rel.replace(/\.mdx$/, '')
    rel = rel.replace(/\/index$/, '')
    return rel === 'index' ? siteBase : `${siteBase}/${rel}`
}

function stripFrontmatter(raw) {
    const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/)
    if (!m) return { title: null, body: raw }
    const yaml = m[1]
    const body = m[2]
    const titleMatch = yaml.match(/^title:\s*['"]?(.+?)['"]?\s*$/m)
    return { title: titleMatch ? titleMatch[1] : null, body }
}

function splitByH2(body, title) {
    const parts = body.split(/^##\s+(.+)$/m)
    const out = []
    if (parts[0].trim().length > 0) {
        out.push({ section: null, text: parts[0].trim() })
    }
    for (let i = 1; i < parts.length; i += 2) {
        const section = parts[i].trim()
        const text = (parts[i + 1] ?? '').trim()
        out.push({ section, text })
    }
    return out
}

function sanitize(s) {
    return s
        .replace(/<[A-Z][^>]*\/>/g, ' ') // self-closing JSX (e.g. <Card/>) → drop
        // Strip JSX tags BUT KEEP the inner text. The earlier version was
        // removing the entire paired component including its body, which
        // killed every step inside <Steps>...</Steps> + every accordion body.
        .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
        .replace(/```[\s\S]*?```/g, ' ') // fenced code blocks
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // images
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links → text only
        .replace(/[`*_~]/g, '') // inline markers
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 4000) // metadata cap; embedding model also caps around here
}

function sha1(s) {
    return createHash('sha1').update(s).digest('hex')
}

function synthesizeQuestion(title, section) {
    // Section: "Creating a Token" → "How do I create a token in Title?"
    // Section: "Air-Gapped Deployments" → no transform (no gerund); skip
    const m = section.match(/^([A-Z][a-z]+)\b\s*(.*)$/)
    if (!m) return null
    const gerund = m[1].toLowerCase()
    const rest = m[2].trim()
    const verb = VERB_MAP[gerund]
    if (!verb) return null
    const tail = rest ? ` ${rest.toLowerCase()}` : ''
    return `How do I ${verb}${tail} in ${title}?`
}

/** Chunks for one page's raw text. `path` is only used for the url. */
export function chunksForPage(raw, url) {
    const { title, body } = stripFrontmatter(raw)
    const chunks = []
    for (const c of splitByH2(body, title)) {
        const text = sanitize(c.text)
        if (text.length < 40) continue // skip tiny stubs
        const id = sha1(`${url}#${c.section ?? ''}::${text}`).slice(0, 32)
        chunks.push({ id, url, title, section: c.section, text, kind: 'body' })
        if (c.section) {
            const q = synthesizeQuestion(title, c.section)
            if (q) {
                const qId = sha1(`${url}#${c.section}::Q`).slice(0, 32)
                chunks.push({ id: qId, url, title, section: c.section, text, kind: 'question', embedText: q })
            }
        }
    }
    return chunks
}

export async function buildChunks(docsRoot, siteBase) {
    const paths = await listMdx(docsRoot)
    const chunks = []
    for (const path of paths) {
        chunks.push(...chunksForPage(await readFile(path, 'utf8'), mdxPathToUrl(path, docsRoot, siteBase)))
    }
    return { paths, chunks }
}

/** ids in `indexed` that are not in `current`, sorted, with the page url when known. */
export function staleIds(indexed, current) {
    const keep = new Set(current)
    return [...new Set(indexed)].filter((id) => !keep.has(id)).sort()
}

/** List every id in the index. Returns null when the list endpoint is unavailable. */
export async function listIndexedIds({ fetchFn, cfBase, headers, index }) {
    const ids = []
    let cursor = ''
    for (let guard = 0; guard < 1000; guard++) {
        const url = `${cfBase}/vectorize/v2/indexes/${index}/list?count=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
        const r = await fetchFn(url, { method: 'GET', headers })
        if (!r.ok) return null
        const json = await r.json()
        if (!json.success) return null
        for (const v of json.result?.vectors ?? []) ids.push(v.id)
        if (!json.result?.isTruncated || !json.result?.nextCursor) return ids
        cursor = json.result.nextCursor
    }
    return null
}

/**
 * Fallback when the list endpoint is unavailable: every id any historic docs commit ever
 * produced with the same chunker. `git` is an injected runner `(args) => string`.
 */
export function historicIds(git, siteBase) {
    const ids = new Set()
    const commits = git(['rev-list', '--all']).split('\n').filter(Boolean)
    for (const c of commits) {
        const files = git(['ls-tree', '-r', '--name-only', c]).split('\n').filter((f) => f.endsWith('.mdx'))
        for (const f of files) {
            let raw
            try {
                raw = git(['show', `${c}:${f}`])
            } catch {
                continue
            }
            let rel = f.replace(/\.mdx$/, '').replace(/\/index$/, '')
            const url = rel === 'index' ? siteBase : `${siteBase}/${rel}`
            for (const ch of chunksForPage(raw, url)) ids.add(ch.id)
        }
    }
    return ids
}

export async function deleteByIds({ fetchFn, cfBase, headers, index }, ids, batch = 100) {
    let deleted = 0
    for (let i = 0; i < ids.length; i += batch) {
        const slice = ids.slice(i, i + batch)
        const r = await fetchFn(`${cfBase}/vectorize/v2/indexes/${index}/delete_by_ids`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ ids: slice }),
        })
        if (!r.ok) throw new Error(`delete_by_ids ${r.status}: ${(await r.text()).slice(0, 200)}`)
        const json = await r.json()
        if (!json.success) throw new Error(`delete_by_ids error: ${JSON.stringify(json.errors)}`)
        deleted += slice.length
    }
    return deleted
}
