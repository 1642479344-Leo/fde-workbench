import type { ReactNode } from 'react'

/** 极简 Markdown 渲染（段落 / 列表 / 加粗 / 小标题），给 AI 回复用，不引入额外依赖 */
function inline(text: string, keyBase: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
      return <strong key={keyBase + i}>{p.slice(2, -2)}</strong>
    }
    if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
      return (
        <code key={keyBase + i} className="px-1 py-0.5 rounded bg-[#f3efea] text-[13px]">
          {p.slice(1, -1)}
        </code>
      )
    }
    return <span key={keyBase + i}>{p}</span>
  })
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let para: string[] = []

  const flushPara = () => {
    if (para.length) {
      blocks.push(<p key={'p' + blocks.length}>{inline(para.join(' '), 'p' + blocks.length)}</p>)
      para = []
    }
  }
  const flushList = () => {
    if (list) {
      const items = list.items.map((it, i) => <li key={i}>{inline(it, 'li' + i)}</li>)
      blocks.push(list.ordered ? <ol key={'l' + blocks.length}>{items}</ol> : <ul key={'l' + blocks.length}>{items}</ul>)
      list = null
    }
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flushPara()
      flushList()
      continue
    }
    const h = line.match(/^#{1,6}\s+(.*)$/)
    const ul = line.match(/^[-*•]\s+(.*)$/)
    const ol = line.match(/^\d+[.、)]\s*(.*)$/)
    if (h) {
      flushPara()
      flushList()
      blocks.push(<h4 key={'h' + blocks.length}>{inline(h[1], 'h' + blocks.length)}</h4>)
    } else if (ul || ol) {
      flushPara()
      const ordered = Boolean(ol)
      if (!list || list.ordered !== ordered) {
        flushList()
        list = { ordered, items: [] }
      }
      list.items.push((ul ?? ol)![1])
    } else {
      flushList()
      para.push(line)
    }
  }
  flushPara()
  flushList()
  return <div className="prose-warm">{blocks}</div>
}
