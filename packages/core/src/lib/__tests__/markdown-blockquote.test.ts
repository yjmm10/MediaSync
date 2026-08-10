import { describe, expect, it } from 'vitest'
import {
  normalizeBlockquoteLineBreaks,
  normalizeBlockquoteParagraphBreaks,
} from '../markdown-blockquote'

describe('normalizeBlockquoteLineBreaks', () => {
  it('default adds trailing \\ on every non-list quote line including last', () => {
    const input = ['> a', '> b', '> c'].join('\n')
    const out = normalizeBlockquoteLineBreaks(input)
    expect(out).toBe(['> a  \\', '> b  \\', '> c  \\'].join('\n'))
  })

  it('skipLastQuoteLine omits \\ on last quote line', () => {
    const input = ['> a', '> b', '> c'].join('\n')
    const out = normalizeBlockquoteLineBreaks(input, { skipLastQuoteLine: true })
    expect(out).toBe(['> a  \\', '> b  \\', '> c'].join('\n'))
  })

  it('skipLastQuoteLine does not add \\ when next line leaves the quote', () => {
    const input = ['> only', '', 'body'].join('\n')
    const out = normalizeBlockquoteLineBreaks(input, { skipLastQuoteLine: true })
    expect(out).toBe(input)
  })

  it('does not add \\ on list lines', () => {
    const input = ['> - item', '> text', '> 1. num'].join('\n')
    const out = normalizeBlockquoteLineBreaks(input, { skipLastQuoteLine: true })
    expect(out).toBe(['> - item', '> text  \\', '> 1. num'].join('\n'))
  })

  it('does not duplicate existing trailing \\', () => {
    const input = ['> already \\', '> next'].join('\n')
    const out = normalizeBlockquoteLineBreaks(input, { skipLastQuoteLine: true })
    expect(out).toBe(['> already \\', '> next'].join('\n'))
  })
})

describe('normalizeBlockquoteParagraphBreaks', () => {
  it('inserts blank quote lines between text and around lists', () => {
    const input = [
      '> **作者：lusca**',
      '> - 你们在干嘛',
      '> - dfd',
      '> **我们一起玩吧**',
      '> 你是谁呀',
      '> 1. 版本：lusca-paper-blog v1.5.0',
      '> 2. 出处：https://github.com/yjmm10/lusca-skill/tree/main/skills/lusca-paper-blog',
      '> 打发打发',
    ].join('\n')

    const out = normalizeBlockquoteParagraphBreaks(input)
    expect(out).toBe(
      [
        '> **作者：lusca**',
        '>',
        '> - 你们在干嘛',
        '> - dfd',
        '>',
        '> **我们一起玩吧**',
        '>',
        '> 你是谁呀',
        '>',
        '> 1. 版本：lusca-paper-blog v1.5.0',
        '> 2. 出处：https://github.com/yjmm10/lusca-skill/tree/main/skills/lusca-paper-blog',
        '>',
        '> 打发打发',
      ].join('\n'),
    )
  })

  it('collapses blank lines inside a list and keeps items consecutive', () => {
    const input = ['> - a', '>', '> - b', '> text'].join('\n')
    const out = normalizeBlockquoteParagraphBreaks(input)
    expect(out).toBe(['> - a', '> - b', '>', '> text'].join('\n'))
  })

  it('strips trailing hard-break backslashes', () => {
    const input = ['> hello  \\', '> - item'].join('\n')
    const out = normalizeBlockquoteParagraphBreaks(input)
    expect(out).toBe(['> hello', '>', '> - item'].join('\n'))
  })

  it('does not touch non-quote content', () => {
    const input = ['para', '> q', 'after'].join('\n')
    const out = normalizeBlockquoteParagraphBreaks(input)
    expect(out).toBe(['para', '> q', 'after'].join('\n'))
  })
})
