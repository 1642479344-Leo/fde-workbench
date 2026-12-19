import { useEffect, useMemo, useState } from 'react'
import {
  Award,
  BookmarkCheck,
  Check,
  Copy,
  PauseCircle,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { Markdown } from './Markdown'
import { useAsk } from './AskLayer'
import { getPasscode, listAskNotes } from '../lib/ai'
import { usePersistentState } from '../lib/persist'
import { localDateKey, type AskNote, type Quest, type StudyLog, type WorkbenchState } from '../types'

type ReviewFilter = 'all' | 'review' | 'stuck' | 'notes' | 'cards'

interface ReviewViewProps {
  state: WorkbenchState
  allQuests: Quest[]
  logs: StudyLog[]
  hasPasscode: boolean
  onStartQuest: (quest: Quest) => void
  onClearStuck: (quest: Quest) => void
  onToast: (msg: string) => void
}

function formatTimeLabel(iso?: string): string {
  if (!iso) return '刚刚'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '近期'
  const key = localDateKey(d)
  const today = localDateKey()
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (key === today) return `今天 ${hhmm}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`
}

export function ReviewView({
  state,
  allQuests,
  logs,
  hasPasscode,
  onStartQuest,
  onClearStuck,
  onToast,
}: ReviewViewProps) {
  const [filter, setFilter] = usePersistentState<ReviewFilter>('review_filter', 'all')
  const [askNotes, setAskNotes] = useState<AskNote[]>([])
  const [loadingNotes, setLoadingNotes] = useState(false)
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const { openAsk } = useAsk()

  const loadNotes = async () => {
    if (!getPasscode()) return
    setLoadingNotes(true)
    try {
      const notes = await listAskNotes()
      setAskNotes(notes)
    } catch {
      // 云端尚未配置密钥时静默降级，不打扰浏览
    } finally {
      setLoadingNotes(false)
    }
  }

  useEffect(() => {
    if (!hasPasscode || !getPasscode()) return
    let alive = true
    listAskNotes()
      .then((notes) => {
        if (alive) setAskNotes(notes)
      })
      .catch(() => {
        // 云端尚未配置密钥时静默降级
      })
    return () => {
      alive = false
    }
  }, [hasPasscode])

  // 当前待解决卡点（来自各关卡 progress.stuckNote）
  const activeStucks = useMemo(
    () =>
      allQuests
        .filter((q) => Boolean(state.quest_progress[q.id]?.stuckNote))
        .map((q) => ({
          quest: q,
          note: state.quest_progress[q.id].stuckNote!,
        })),
    [allQuests, state.quest_progress],
  )

  // 过滤出复盘相关日志（排除灵感和改期，灵感单独在灵感暂存 Tab）
  const reviewLogs = useMemo(
    () =>
      logs.filter((l) =>
        ['quest_complete', 'difficulty_flag', 'micro_review', 'stuck', 'feynman_submit'].includes(
          l.action_type,
        ),
      ),
    [logs],
  )

  // 合并时间线（学习日志 + 已存入复盘的 AI 问答，按时间倒序）
  const timeline = useMemo(() => {
    type Item =
      | { kind: 'log'; time: number; log: StudyLog }
      | { kind: 'note'; time: number; note: AskNote }

    const items: Item[] = []
    if (filter === 'all' || filter === 'review' || filter === 'stuck') {
      for (const l of reviewLogs) {
        if (filter === 'stuck' && l.action_type !== 'stuck') continue
        if (filter === 'review' && l.action_type === 'stuck') continue
        const t = l.created_at ? new Date(l.created_at).getTime() : 0
        items.push({ kind: 'log', time: Number.isNaN(t) ? 0 : t, log: l })
      }
    }
    if (filter === 'all' || filter === 'notes') {
      for (const n of askNotes) {
        const t = new Date(n.created_at).getTime()
        items.push({ kind: 'note', time: Number.isNaN(t) ? 0 : t, note: n })
      }
    }
    return items.sort((a, b) => b.time - a.time)
  }, [askNotes, filter, reviewLogs])

  // 一键复制今日复盘摘要（兜底给晚间复盘或 Obsidian 粘贴）
  const handleCopySummary = async () => {
    const today = localDateKey()
    const todayLogs = reviewLogs.filter((l) => l.created_at && localDateKey(new Date(l.created_at)) === today)
    const targetLogs = todayLogs.length > 0 ? todayLogs : reviewLogs.slice(0, 5)
    const todayMin =
      state.daily_minutes?.[today] ?? (state.last_active_date === today ? state.today_minutes : 0)

    const lines: string[] = [
      `# FDE 每日复盘摘要（${today}）`,
      `- 今日专注：${todayMin} 分钟｜已通关卡：${state.completed_quests.length}/${allQuests.length}`,
    ]

    if (activeStucks.length > 0) {
      lines.push(
        `\n## 待解决卡点`,
        ...activeStucks.map((s) => `- 【${s.quest.title}】${s.note}`),
      )
    }

    if (targetLogs.length > 0) {
      lines.push(
        `\n## 学习与初评记录`,
        ...targetLogs.map((l) => {
          const scoreStr = l.ai_score != null ? `（AI初评 ${l.ai_score}/100）` : ''
          return `- [${l.quest_title}]${scoreStr} ${l.note ?? ''}`
        }),
      )
    }

    if (askNotes.length > 0) {
      lines.push(
        `\n## 存入复盘的问答精选`,
        ...askNotes.slice(0, 5).map(
          (n) => `- 问：${n.question}${n.selected_text ? `（引用：${n.selected_text}）` : ''}\n  答：${n.answer.slice(0, 180)}`,
        ),
      )
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      onToast(todayLogs.length > 0 ? '已复制今日复盘摘要' : '今日暂无新打卡，已复制最近一次复盘摘要')
    } catch {
      onToast('浏览器限制了自动复制，请稍后再试')
    }
  }

  const cards = state.delivery_cards ?? []

  return (
    <div className="space-y-5 anim-fade-up">
      {/* 顶部标题栏 + 低调的一键复制今日复盘摘要小图标 */}
      <header className="pt-2 flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="text-[11px] uppercase tracking-[0.14em] text-[#8a7e72] font-medium">
            02 · REVIEW &amp; NOTES
          </div>
          <h1 className="font-serif-cn text-[26px] font-bold text-[#1f1f1f] leading-tight">
            复盘沉淀
          </h1>
          <p className="text-[13.5px] text-[#8a7e72]">
            微复盘、AI 初评、待解卡点与精选问答都在这里按时间沉淀
          </p>
        </div>

        <button
          onClick={() => void handleCopySummary()}
          title="一键复制今日复盘摘要"
          aria-label="一键复制今日复盘摘要"
          className="mt-4 w-9 h-9 rounded-full bg-[#f3efea] text-[#6f645a] flex items-center justify-center shrink-0 active:bg-[#e7e0d8]"
        >
          <Copy className="w-4 h-4" />
        </button>
      </header>

      {/* 分类胶囊筛选 */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: 'all', label: '全部时间线' },
            { id: 'review', label: '微复盘与初评' },
            { id: 'stuck', label: `待解卡点${activeStucks.length ? ` (${activeStucks.length})` : ''}` },
            { id: 'notes', label: `存入问答${askNotes.length ? ` (${askNotes.length})` : ''}` },
            { id: 'cards', label: `交付卡片 (${cards.length})` },
          ] as { id: ReviewFilter; label: string }[]
        ).map((tab) => {
          const active = filter === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] transition-colors ${
                active ? 'bg-[#d97757] text-white font-medium' : 'bg-[#f3efea] text-[#6f645a]'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* 待解决卡点柔和置顶区 */}
      {(filter === 'all' || filter === 'stuck') && activeStucks.length > 0 && (
        <section className="space-y-2.5">
          <div className="text-[12.5px] text-[#8a7e72] px-0.5">当前待解开的卡点</div>
          {activeStucks.map(({ quest, note }) => (
            <div key={quest.id} className="paper p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="pill">
                  <PauseCircle className="w-3.5 h-3.5" />
                  卡点待解
                </span>
                <div className="flex items-center gap-2 text-[12.5px]">
                  <button
                    onClick={() => onClearStuck(quest)}
                    className="text-[#8a7e72] px-2 py-0.5 rounded-full active:bg-[#f3efea] inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    已解开
                  </button>
                  <button
                    onClick={() => onStartQuest(quest)}
                    className="text-[#b9613f] font-medium px-2 py-0.5"
                  >
                    回本关看看 →
                  </button>
                </div>
              </div>
              <div className="text-[14.5px] font-medium text-[#1f1f1f]">{quest.title}</div>
              <div className="rounded-xl bg-[#f3efea] px-3 py-2 text-[13.5px] text-[#5e544b] leading-relaxed">
                {note}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* 已解锁 FDE 实战交付作品卡片视图 */}
      {filter === 'cards' && (
        <section className="space-y-3">
          {cards.length === 0 ? (
            <div className="paper-lg p-6 text-center text-[13.5px] text-[#8a7e72] leading-relaxed">
              通关带有作品认证的主线章节后，你的可复用 FDE 实战交付卡片会沉淀在这里。
            </div>
          ) : (
            cards.map((card) => (
              <article key={card.id} className="paper-lg p-5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="pill pill-accent">
                    <Award className="w-3.5 h-3.5" />
                    {card.badge}
                  </span>
                  <span className="text-[11.5px] text-[#8a7e72]">
                    {formatTimeLabel(card.unlockedAt)}
                  </span>
                </div>
                <h3 className="font-serif-cn text-[18px] font-bold text-[#1f1f1f]">{card.title}</h3>
                <p className="text-[14px] text-[#4f463f] leading-relaxed">{card.summary}</p>
                <div className="rounded-xl bg-[#f3efea] px-3.5 py-2.5 text-[12.5px] text-[#6f645a]">
                  可复用交付物：{card.deliverable}
                </div>
                {card.feynmanHighlight && (
                  <div className="text-[13px] text-[#8a7e72] leading-relaxed">
                    当时的费曼总结：「{card.feynmanHighlight}」
                  </div>
                )}
              </article>
            ))
          )}
        </section>
      )}

      {/* 主时间线 */}
      {filter !== 'cards' && (
        <section className="space-y-3">
          {filter === 'notes' && (
            <div className="flex items-center justify-between px-0.5 text-[12.5px] text-[#8a7e72]">
              <span>来自划词提问抽屉「存入复盘」的问答</span>
              {hasPasscode && (
                <button
                  onClick={() => void loadNotes()}
                  className="inline-flex items-center gap-1 text-[#6f645a]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingNotes ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              )}
            </div>
          )}

          {timeline.length === 0 ? (
            <div className="paper-lg p-6 text-center text-[13.5px] text-[#8a7e72] leading-relaxed">
              {filter === 'notes'
                ? hasPasscode
                  ? '还没有存入复盘的问答。学习时轻点虚线术语提问，点 AI 回复左下角的「存入复盘」就会出现在这里。'
                  : '解锁访问口令并配置云端密钥后，你在提问抽屉里点「存入复盘」的精选问答会自动同步到这里。'
                : '暂无对应记录，去「学习计划」开启今天的实操吧。'}
            </div>
          ) : (
            timeline.map((item, idx) => {
              if (item.kind === 'note') {
                const n = item.note
                const questTitle = allQuests.find((q) => q.id === n.level_id)?.title
                const expanded = expandedNotes[n.id] ?? n.answer.length <= 220
                const shownAnswer = expanded ? n.answer : `${n.answer.slice(0, 220)}…`

                return (
                  <article key={`note-${n.id}`} className="paper p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[#8a7e72]">
                      <span className="pill pill-accent">
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        存入问答
                      </span>
                      <span>{formatTimeLabel(n.created_at)}</span>
                    </div>

                    {questTitle && (
                      <div className="text-[12px] text-[#8a7e72]">关联关卡：{questTitle}</div>
                    )}

                    {n.selected_text && (
                      <div className="rounded-xl bg-[#f3efea] px-3 py-2 text-[12.5px] text-[#6f645a]">
                        引用：「{n.selected_text}」
                      </div>
                    )}

                    <div className="text-[14.5px] font-semibold text-[#1f1f1f] leading-snug">
                      问：{n.question}
                    </div>

                    <div className="text-[14px] leading-[1.72] text-[#2f2b28]">
                      <Markdown text={shownAnswer} />
                    </div>

                    {n.answer.length > 220 && (
                      <button
                        onClick={() =>
                          setExpandedNotes((p) => ({ ...p, [n.id]: !expanded }))
                        }
                        className="text-[12.5px] text-[#b9613f] font-medium"
                      >
                        {expanded ? '收起回答' : '展开完整回答'}
                      </button>
                    )}
                  </article>
                )
              }

              const l = item.log
              const typeBadge =
                l.action_type === 'micro_review'
                  ? '微复盘'
                  : l.action_type === 'stuck'
                    ? '卡点记录'
                    : l.action_type === 'difficulty_flag'
                      ? '啃下难点'
                      : '通关复述'

              const grade = l.ai_feedback ?? state.quest_progress[l.quest_id]?.aiGrade ?? null
              const score = l.ai_score ?? grade?.score ?? null

              return (
                <article key={l.id ?? `log-${idx}`} className="paper p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[12px] text-[#8a7e72]">
                    <div className="flex items-center gap-1.5">
                      <span className={l.action_type === 'micro_review' ? 'pill pill-accent' : 'pill'}>
                        {typeBadge}
                      </span>
                      {score != null && (
                        <span className="pill">
                          <Sparkles className="w-3 h-3 text-[#d97757]" />
                          初评 {score}/100{grade?.tier ? ` · ${grade.tier}` : ''}
                        </span>
                      )}
                    </div>
                    <span>{formatTimeLabel(l.created_at)}</span>
                  </div>

                  <div className="font-serif-cn text-[16px] font-bold text-[#1f1f1f] leading-snug">
                    {l.quest_title}
                  </div>

                  {l.note && (
                    <p className="text-[14px] text-[#3c3632] leading-relaxed">{l.note}</p>
                  )}

                  {grade && l.action_type !== 'micro_review' && (
                    <div className="rounded-2xl bg-[#faf7f3] p-3 space-y-1.5 text-[12.5px] leading-relaxed">
                      <div className="text-[#2f2b28]">
                        <strong className="text-[#1f1f1f]">亮点：</strong>
                        {grade.highlight}
                      </div>
                      <div className="text-[#5e544b]">
                        <strong className="text-[#1f1f1f]">可补全盲区：</strong>
                        {grade.gap}
                      </div>
                      <div className="pt-0.5 text-right">
                        <button
                          onClick={() =>
                            openAsk({
                              quote: `${l.quest_title}｜初评盲区：${grade.gap}`,
                              question: '帮我结合一个真实客户场景，把这个盲区讲透？',
                              level: { id: l.quest_id, title: l.quest_title },
                            })
                          }
                          className="text-[#b9613f] font-medium"
                        >
                          围绕盲区追问 →
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })
          )}
        </section>
      )}
    </div>
  )
}
