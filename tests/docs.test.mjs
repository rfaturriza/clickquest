// Release documentation checks (US-006): the required documents exist, cover the required topics,
// link only to files and headings that exist, and agree with package.json and the code.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { CHALLENGE_LIMITS } from '../src/server/rules.ts'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8')
const DOCS = ['README.md', 'CONTRIBUTING.md', 'docs/self-hosting.md', 'docs/sample-bias.md', 'docs/public-challenges.md']
const pkg = JSON.parse(read('package.json'))

/** GitHub-style heading anchors. */
export const slug = (h) =>
  h.trim().toLowerCase().replace(/[`*_]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
const headings = (md) => [...md.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1]))
/** Relative markdown links outside code blocks: [text](target). */
export const links = (md) =>
  [...md.replace(/```[\s\S]*?```/g, '').matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((t) => !/^[a-z]+:/i.test(t))

/** Returns a list of broken links in one document. */
export function brokenLinks(file, md, readFile = read, exists = (p) => existsSync(path.join(ROOT, p))) {
  const broken = []
  for (const target of links(md)) {
    const [rel, anchor] = target.split('#')
    const resolved = rel ? path.normalize(path.join(path.dirname(file), rel)) : file
    if (rel && !exists(resolved)) {
      broken.push(`${target} (missing file)`)
      continue
    }
    if (anchor && resolved.endsWith('.md') && !headings(readFile(resolved)).includes(anchor))
      broken.push(`${target} (missing heading)`)
  }
  return broken
}

test('docs: the required release documents exist', () => {
  for (const f of [...DOCS, 'LICENSE']) assert.ok(existsSync(path.join(ROOT, f)), `${f} exists`)
})

test('docs: README covers local start, self-hosting, sample bias, contributing and license', () => {
  const h = headings(read('README.md'))
  for (const want of ['local-start', 'self-hosting', 'sample-bias', 'contributing', 'license'])
    assert.ok(h.includes(want), `README has a "${want}" section`)
  const readme = read('README.md')
  assert.match(readme, /Node\.js 24/, 'states the Node version')
  assert.equal(pkg.engines.node, '>=24', 'README matches engines')
  assert.match(readme, /npm run dev/)
  assert.match(readme, /demo\.html/, 'mentions the demo snapshot')
  assert.ok(readme.includes('[MIT License](LICENSE)') && !readme.includes('**draft**'))
})

test('docs: every npm script named in the docs exists in package.json', () => {
  for (const f of DOCS) {
    for (const [, name] of read(f).matchAll(/npm run ([a-z][\w:-]*)/g))
      assert.ok(name in pkg.scripts, `${f} mentions "npm run ${name}", which package.json does not define`)
  }
  assert.equal(pkg.scripts['check:release'], 'npm run verify && npm run e2e')
  assert.match(pkg.scripts.verify, /npm test/)
  assert.match(pkg.scripts.verify, /tsc --noEmit/)
  assert.match(pkg.scripts.verify, /npm run build/)
})

test('docs: links point to files and headings that exist', () => {
  for (const f of DOCS) assert.deepEqual(brokenLinks(f, read(f)), [], `${f} has broken links`)
})

test('docs: the link checker catches missing files and headings (failure path)', () => {
  const files = { 'docs/a.md': '# Real heading\n' }
  const exists = (p) => p in files
  const readFile = (p) => files[p]
  const md = '[ok](a.md#real-heading) [gone](missing.md) [bad](a.md#no-such) [web](https://example.org) ```\n[code](x.md)\n```'
  assert.deepEqual(brokenLinks('docs/b.md', md, readFile, exists), ['missing.md (missing file)', 'a.md#no-such (missing heading)'])
  assert.equal(slug('Hosting with Supabase'), 'hosting-with-supabase')
  assert.equal(slug('Regenerating demo.html'), 'regenerating-demohtml')
})

test('docs: self-hosting guide matches the code', () => {
  const doc = read('docs/self-hosting.md')
  const used = new Set()
  for (const dir of ['src/server', 'src/app']) {
    const walk = (d) => {
      for (const e of readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const p = path.join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.tsx?$/.test(e.name)) for (const [, v] of read(p).matchAll(/process\.env\.([A-Z_]+)/g)) used.add(v)
      }
    }
    walk(dir)
  }
  assert.ok(used.size > 0)
  for (const v of used) assert.ok(doc.includes('`' + v + '`'), `self-hosting documents ${v}`)
  for (const h of ['X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto']) assert.ok(doc.includes(h), `documents ${h}`)
  assert.match(doc, /one\*\* instance|exactly \*\*one\*\*/i, 'warns against several instances')
  assert.match(doc, new RegExp(`${CHALLENGE_LIMITS.maxResponses}-response`), 'response cap matches the code')
  assert.match(doc, new RegExp(`${CHALLENGE_LIMITS.maxResponsesPerAddress} responses per network address`))
  assert.ok(CHALLENGE_LIMITS.maxCreateBodyBytes < 9 * 1024 * 1024, 'the 9 MB proxy limit is enough for uploads')
  assert.match(doc, /Schema only/, 'is honest that the Supabase adapter is not shipped')
})

test('docs: sample bias guide covers the main sources and quotes the real limits and labels', () => {
  const doc = read('docs/sample-bias.md')
  for (const topic of ['Who gets the link', 'Self-selection', 'Small samples', 'Device and screen size', 'Static screenshot', 'Task wording', 'Demo data'])
    assert.ok(doc.includes(topic), `covers ${topic}`)
  assert.match(doc, new RegExp(`${CHALLENGE_LIMITS.maxResponsesPerAddress} responses per network address`))
  assert.match(doc, new RegExp(`${CHALLENGE_LIMITS.maxMs / 60000} minutes`), 'time cap matches the code')
  assert.match(doc, /31 sample clicks \+ your blue marker/, 'quotes the real demo label')
  assert.ok(read('src/app/Demo.tsx').includes('31 sample clicks + your blue marker'), 'demo label still exists')
})

test('docs: contribution guide lists the checks and the design system', () => {
  const doc = read('CONTRIBUTING.md')
  for (const s of ['npm run verify', 'npm run e2e', 'npm run check:release', 'npm run check:db', 'release.e2e.mjs'])
    assert.ok(doc.includes(s), `mentions ${s}`)
  for (const w of ['1440', '768', '390', '360']) assert.ok(doc.includes(w), `mentions ${w} px`)
  assert.match(doc, /prefers-reduced-motion/)
  assert.match(doc, /keyboard/i)
  assert.ok(existsSync(path.join(ROOT, 'tests/e2e/release.e2e.mjs')))
})

test('license: standard MIT text, declared in package.json', () => {
  const lic = read('LICENSE')
  assert.match(lic, /^MIT License\n\nCopyright \(c\) \d{4} .+\n/)
  assert.match(lic, /Permission is hereby granted, free of charge, to any person obtaining a copy/)
  assert.match(lic, /THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND/)
  assert.equal(pkg.license, 'MIT')
})
