// FDE 关键术语表：在关卡文本里自动加虚线下划线，轻点即可提问
import type { Quest } from '../types'

export const BASE_TERMS = [
  'Human-in-the-loop',
  '人机协同',
  'MVP',
  'API 回调',
  'API',
  'Webhook',
  'RAG',
  'System Prompt',
  'Prompt',
  'Agent',
  'Evals',
  'Trace',
  'Bad Cases',
  '知识库',
  '提示词',
  '转人工',
  '最后一公里',
  'Demo',
  'FDE',
  'SOP',
  'ROI',
  '工作流',
  '兜底',
]

export function collectTerms(quest?: Quest | null): string[] {
  const fromQuest = (quest?.keyPoints ?? []).map((k) => k.term.split(/[（(]/)[0].trim()).filter(Boolean)
  const all = [...new Set([...fromQuest, ...BASE_TERMS])].filter((t) => t.length >= 2)
  // 长词优先，避免 "API 回调" 被 "API" 截断
  return all.sort((a, b) => b.length - a.length)
}

function escapeReg(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function splitByTerms(text: string, terms: string[]): { text: string; term: boolean }[] {
  if (!text || terms.length === 0) return [{ text, term: false }]
  const reg = new RegExp(`(${terms.map(escapeReg).join('|')})`, 'g')
  const out: { text: string; term: boolean }[] = []
  let last = 0
  const seen = new Set<string>()
  for (const m of text.matchAll(reg)) {
    const idx = m.index ?? 0
    if (idx > last) out.push({ text: text.slice(last, idx), term: false })
    // 同一段落里同一个词只标第一次，避免满屏虚线
    const isFirst = !seen.has(m[0])
    seen.add(m[0])
    out.push({ text: m[0], term: isFirst })
    last = idx + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), term: false })
  return out
}
