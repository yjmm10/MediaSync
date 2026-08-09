import { describe, expect, it } from 'vitest'
import {
  normalizeLocalMdTitleOrder,
  parseMarkdown,
} from '../src/lib/local-markdown'
import {
  extractFrontmatterTitle,
  serializeMarkdownWithTitle,
  stripYamlFrontmatter,
} from '../src/lib/article-meta'

const SAMPLE = `---
title: From FM
cover: ./c.png
abstract: A short blurb
tags: [foo, bar]
category: Frontend
---
# From H1

body text
`

describe('normalizeLocalMdTitleOrder', () => {
  it('keeps a complete permutation', () => {
    expect(normalizeLocalMdTitleOrder(['filename', 'frontmatter', 'h1'])).toEqual([
      'filename',
      'frontmatter',
      'h1',
    ])
  })

  it('maps legacy frontmatter enum', () => {
    expect(normalizeLocalMdTitleOrder('frontmatter')).toEqual([
      'frontmatter',
      'h1',
      'filename',
    ])
  })

  it('maps legacy filename enum', () => {
    expect(normalizeLocalMdTitleOrder('filename')).toEqual([
      'filename',
      'h1',
      'frontmatter',
    ])
  })

  it('falls back for auto/h1/invalid', () => {
    expect(normalizeLocalMdTitleOrder('auto')).toEqual(['h1', 'frontmatter', 'filename'])
    expect(normalizeLocalMdTitleOrder('h1')).toEqual(['h1', 'frontmatter', 'filename'])
    expect(normalizeLocalMdTitleOrder(['h1'])).toEqual(['h1', 'frontmatter', 'filename'])
    expect(normalizeLocalMdTitleOrder(null)).toEqual(['h1', 'frontmatter', 'filename'])
  })
})

describe('parseMarkdown title order', () => {
  it('default prefers H1 over frontmatter', () => {
    const r = parseMarkdown(SAMPLE, 'file-name')
    expect(r.title).toBe('From H1')
    expect(r.body).toBe('body text')
    expect(r.cover).toBe('./c.png')
    expect(r.summary).toBe('A short blurb')
  })

  it('respects frontmatter-first order', () => {
    const r = parseMarkdown(SAMPLE, 'file-name', {
      titleOrder: ['frontmatter', 'h1', 'filename'],
    })
    expect(r.title).toBe('From FM')
    expect(r.body).toContain('# From H1')
  })

  it('respects filename-first order', () => {
    const r = parseMarkdown(SAMPLE, 'file-name', {
      titleOrder: ['filename', 'h1', 'frontmatter'],
    })
    expect(r.title).toBe('file-name')
    expect(r.body).toContain('# From H1')
  })

  it('falls back to frontmatter when H1 missing', () => {
    const md = `---\ntitle: Only FM\n---\n\nonly body\n`
    const r = parseMarkdown(md, 'only-file')
    expect(r.title).toBe('Only FM')
  })

  it('falls back along the order when preferred source missing', () => {
    const md = `---\nfoo: 1\n---\n\nonly body\n`
    const r = parseMarkdown(md, 'only-file', {
      titleOrder: ['h1', 'frontmatter', 'filename'],
    })
    expect(r.title).toBe('only-file')
  })
})

describe('stripYamlFrontmatter', () => {
  it('extracts title cover summary and body', () => {
    const r = stripYamlFrontmatter(SAMPLE)
    expect(extractFrontmatterTitle('title: From FM\n')).toBe('From FM')
    expect(r.title).toBe('From FM')
    expect(r.cover).toBe('./c.png')
    expect(r.summary).toBe('A short blurb')
    expect(r.body.startsWith('---')).toBe(false)
    expect(r.body).not.toContain('abstract:')
  })

  it('maps banner/summary aliases', () => {
    const fm = `---
banner: ./b.png
summary: Hello
---
body
`
    const r = stripYamlFrontmatter(fm)
    expect(r.cover).toBe('./b.png')
    expect(r.summary).toBe('Hello')
    expect(r.body.trim()).toBe('body')
  })

  it('serializeMarkdownWithTitle round-trips title', () => {
    const out = serializeMarkdownWithTitle('hello', 'T')
    expect(out).toContain('title: T')
    expect(out.trimEnd().endsWith('hello')).toBe(true)
  })
})
