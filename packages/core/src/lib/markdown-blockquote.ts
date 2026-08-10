/**
 * 引用块换行归一化（掘金/火山等平台）
 *
 * - normalizeBlockquoteLineBreaks：行尾加 `\` 硬换行（火山等）
 * - normalizeBlockquoteParagraphBreaks：引用内用空行 `>` 分隔段落/列表块（掘金）
 */

export interface NormalizeBlockquoteOptions {
  /**
   * 为 true 时：仅当下一行仍是引用行才加 `\`（引用块末行不加）。
   * 默认 false：与历史行为一致，凡符合条件的引用行都加。
   */
  skipLastQuoteLine?: boolean
}

export function normalizeBlockquoteLineBreaks(
  markdown: string,
  options?: NormalizeBlockquoteOptions
): string {
  if (!markdown) return markdown
  const skipLast = options?.skipLastQuoteLine === true
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!/^\s*>/.test(line)) continue
    const content = line.replace(/^\s*>\s?/, '')
    if (
      content &&
      !/^\s*[-*+]\s/.test(content) &&
      !/^\s*\d+\.\s/.test(content) &&
      !/\\\s*$/.test(content) &&
      (!skipLast || /^\s*>/.test(lines[i + 1] ?? ''))
    ) {
      lines[i] = line.replace(/\s*$/, '  \\')
    }
  }
  return lines.join('\n')
}

type QuoteKind = 'empty' | 'list' | 'text'

interface QuoteItem {
  content: string
  kind: QuoteKind
}

function classifyQuoteContent(content: string): QuoteKind {
  if (!content.trim()) return 'empty'
  if (/^\s*[-*+]\s/.test(content) || /^\s*\d+\.\s/.test(content)) return 'list'
  return 'text'
}

/** 去掉历史硬换行残留的行尾 \ */
function stripTrailingHardBreak(content: string): string {
  return content.replace(/\s*\\$/, '').trimEnd()
}

function formatQuoteLine(content: string): string {
  if (!content.trim()) return '>'
  return `> ${content}`
}

/**
 * 掘金引用块空行规整：
 * - 文本段之间、文本与列表之间插入空行 `>`
 * - 列表项连续，仅在列表块结束后空行
 * - 不加行尾 `\`
 */
export function normalizeBlockquoteParagraphBreaks(markdown: string): string {
  if (!markdown) return markdown
  const lines = markdown.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    if (!/^\s*>/.test(lines[i])) {
      out.push(lines[i])
      i++
      continue
    }
    const region: string[] = []
    while (i < lines.length && /^\s*>/.test(lines[i])) {
      region.push(lines[i])
      i++
    }
    out.push(...rewriteQuoteRegion(region))
  }
  return out.join('\n')
}

function rewriteQuoteRegion(region: string[]): string[] {
  const items: QuoteItem[] = region.map((line) => {
    const content = stripTrailingHardBreak(line.replace(/^\s*>\s?/, ''))
    return { content, kind: classifyQuoteContent(content) }
  })

  type Block =
    | { type: 'list'; items: QuoteItem[] }
    | { type: 'text'; item: QuoteItem }

  const blocks: Block[] = []
  for (const item of items) {
    if (item.kind === 'empty') continue
    if (item.kind === 'list') {
      const last = blocks[blocks.length - 1]
      if (last?.type === 'list') last.items.push(item)
      else blocks.push({ type: 'list', items: [item] })
    } else {
      blocks.push({ type: 'text', item })
    }
  }

  const result: string[] = []
  for (let b = 0; b < blocks.length; b++) {
    if (b > 0) result.push('>')
    const block = blocks[b]
    if (block.type === 'list') {
      for (const item of block.items) {
        result.push(formatQuoteLine(item.content))
      }
    } else {
      result.push(formatQuoteLine(block.item.content))
    }
  }
  return result
}
