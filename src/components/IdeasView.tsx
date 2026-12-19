import { useMemo, useState } from 'react'
import { ChevronUp, Copy, Lightbulb, Plus, Sparkles } from 'lucide-react'
import { useAsk } from './AskLayer'
import { removeLocal, usePersistentState } from '../lib/persist'
import { localDateKey, type StudyLog } from '../types'

interface IdeasViewProps {
  logs: StudyLog[]
  onSubmitIdea: (tag: string, content: string) => void
  onToast: (msg: string) => void
}

const IDEA_TAGS = ['业务场景', '副业点子', 'Agent 流程', '复盘待问'] as const

function formatIdeaDate(iso?: string): string {
  if (!iso) return '刚刚'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '刚刚'
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (localDateKey(d) === localDateKey()) return `今天 ${hhmm}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`
}

export function IdeasView({ logs, onSubmitIdea, onToast }: IdeasViewProps) {
  const [draft, setDraft] = usePersistentState<string>('draft_idea_text', '')
  const [tag, setTag] = usePersistentState<string>('draft_idea_tag', '业务场景')
  // 有半截草稿时默认展开，提交后自动收起不打断心流
  const [expanded, setExpanded] = useState<boolean>(() => Boolean(draft.trim()))
  const { openAsk } = useAsk()

  const ideaLogs = useMemo(() => logs.filter((l) => l.action_type === 'idea'), [logs])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cleaned = draft.trim()
    if (!cleaned) {
      onToast('先写下一句闪过的念头吧')
      return
    }
    onSubmitIdea(tag, cleaned)
    setDraft('')
    removeLocal('draft_idea_text')
    // 提交后自动收起输入面板，不打断心流
    setExpanded(false)
  }

  return (
    <div className="space-y-5 anim-fade-up">
      <header className="pt-2 space-y-1">
        <div className="text-[11px] uppercase tracking-[0.14em] text-[#8a7e72] font-medium">
          03 · FLEETING IDEAS
        </div>
        <h1 className="font-serif-cn text-[26px] font-bold text-[#1f1f1f] leading-tight">
          灵感暂存
        </h1>
        <p className="text-[13.5px] text-[#8a7e72]">
          把学习时冒出的小工具点子与业务念头先放进盒子里，提交即收起，不打断心流
        </p>
      </header>

      {/* 快速捕捉卡：提交后自动收起为轻量胶囊 */}
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full paper-lg px-5 py-4 flex items-center justify-between text-left active:opacity-90"
        >
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-full bg-[#fbeae3] text-[#d97757] flex items-center justify-center shrink-0">
              <Plus className="w-4.5 h-4.5" />
            </span>
            <div>
              <div className="text-[15px] font-medium text-[#1f1f1f]">记一条刚冒出的灵感…</div>
              <div className="text-[12px] text-[#8a7e72]">支持手机键盘语音输入 · 提交后自动收起</div>
            </div>
          </div>
          <span className="pill shrink-0 whitespace-nowrap">速记</span>
        </button>
      ) : (
        <form onSubmit={handleSubmit} className="paper-lg p-5 space-y-3.5 anim-fade-up">
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-1.5">
              {IDEA_TAGS.map((t) => {
                const active = tag === t
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTag(t)}
                    className={`rounded-full px-3 py-1 text-[12.5px] transition-colors ${
                      active ? 'bg-[#d97757] text-white font-medium' : 'bg-[#f3efea] text-[#6f645a]'
                    }`}
                  >
                    {t}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-label="收起输入框"
              className="p-1.5 rounded-full text-[#8a7e72] active:bg-[#f3efea]"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
          </div>

          <textarea
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="比如：可以帮楼下美容院做一个微信预约空档查询 MVP…"
            autoFocus
            className="field"
          />

          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-[#8a7e72]">草稿实时暂存本机，锁屏不丢</span>
            <button
              type="submit"
              disabled={!draft.trim()}
              className="btn-primary px-5 py-2.5 text-[14px]"
            >
              收入灵感盒
            </button>
          </div>
        </form>
      )}

      {/* 已暂存灵感流 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between px-0.5 text-[12.5px] text-[#8a7e72]">
          <span>已收集 {ideaLogs.length} 条灵感</span>
          <span>同步至云端复盘账本</span>
        </div>

        {ideaLogs.length === 0 ? (
          <div className="paper-lg p-6 text-center space-y-2">
            <div className="w-10 h-10 mx-auto rounded-full bg-[#f3efea] text-[#8a7e72] flex items-center justify-center">
              <Lightbulb className="w-5 h-5" />
            </div>
            <p className="text-[13.5px] text-[#8a7e72] leading-relaxed">
              还没有暂存的灵感。做题时突然想到什么副业场景或疑问，点上方随时丢进来就好。
            </p>
          </div>
        ) : (
          ideaLogs.map((item, idx) => (
            <article key={item.id ?? `idea-${idx}`} className="paper p-4 space-y-2.5">
              <div className="flex items-center justify-between text-[12px] text-[#8a7e72]">
                <span className="pill">{item.quest_title || '灵感速记'}</span>
                <span>{formatIdeaDate(item.created_at)}</span>
              </div>

              <p className="text-[14.5px] text-[#1f1f1f] leading-relaxed whitespace-pre-wrap">
                {item.note}
              </p>

              <div className="pt-0.5 flex items-center justify-end gap-3 text-[12.5px]">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(item.note ?? '')
                      onToast('已复制该条灵感')
                    } catch {
                      onToast('复制未成功，请手动长按复制')
                    }
                  }}
                  className="text-[#8a7e72] inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  复制
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openAsk({
                      quote: item.note ?? '',
                      question: '按 FDE 的 MVP 原则，帮我看看这个想法第一步怎么用最小成本验证？',
                    })
                  }
                  className="text-[#b9613f] font-medium inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  推演 MVP →
                </button>
              </div>
            </article>
          ))
        )}
      </section>
    </div>
  )
}
