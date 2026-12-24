import { useEffect, useMemo, useState } from 'react'
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  KeyRound,
  Laptop,
  PauseCircle,
  Target,
} from 'lucide-react'
import { TermText } from './TermText'
import { useAsk } from './AskLayer'
import { usePersistentState } from '../lib/persist'
import { collectTerms } from '../lib/terms'
import {
  calcLevelFromExp,
  DIMENSION_META,
  localDateKey,
  type Quest,
  type QuestProgress,
  type WorkbenchState,
} from '../types'

export type EnergyMode = '15m' | '30m' | '60m'

interface PlanViewProps {
  state: WorkbenchState
  allQuests: Quest[]
  syncStatus: 'connecting' | 'synced' | 'syncing' | 'local'
  hasPasscode: boolean
  todayFocusMinutes: number
  showCatalog?: boolean
  onToggleCatalog?: () => void
  onStartQuest: (quest: Quest) => void
  onOpenStuck: (quest: Quest) => void
  onRescheduleQuest: (quest: Quest) => void
  onOpenPasscode: () => void
  onOpenProfile?: () => void
}

const ENERGY_OPTIONS: { id: EnergyMode; title: string; sub: string; count: number }[] = [
  { id: '15m', title: '极简保底', sub: '15m', count: 1 },
  { id: '30m', title: '常规推进', sub: '30m', count: 2 },
  { id: '60m', title: '深度冲刺', sub: '60m', count: 3 },
]

function formatChineseDate(d = new Date()): string {
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${weekdays[d.getDay()]}`
}

function calcQuestRatio(quest: Quest, prog?: QuestProgress, completed?: boolean): number {
  if (completed) return 100
  if (!prog) return 12
  const stepTotal = Math.max(1, quest.visualFlow.length)
  const stepDone = prog.checkedSteps?.length ?? 0
  const puzzleTotal = Math.max(1, quest.puzzles.length)
  const puzzleDone = prog.solvedPuzzles?.length ?? 0
  const feynmanDone = prog.feynmanNote?.trim().length >= 6 ? 1 : 0
  const raw = Math.round(((stepDone / stepTotal) * 0.35 + (puzzleDone / puzzleTotal) * 0.4 + feynmanDone * 0.25) * 100)
  return Math.max(12, Math.min(96, raw))
}

function buildDigestText(quest: Quest): string {
  const termsSummary = quest.keyPoints
    .slice(0, 2)
    .map((kp) => `${kp.term}（${kp.plain.replace(/。$/, '')}）`)
    .join('；')
  return `${quest.subtitle}。本关重点围绕 ${termsSummary} 展开实操演练。`
}

export function PlanView({
  state,
  allQuests,
  syncStatus,
  hasPasscode,
  todayFocusMinutes,
  showCatalog,
  onToggleCatalog,
  onStartQuest,
  onOpenStuck,
  onRescheduleQuest,
  onOpenPasscode,
  onOpenProfile,
}: PlanViewProps) {
  const [energy, setEnergy] = usePersistentState<EnergyMode>('energy_mode', '30m')
  const [localShowCatalog, setLocalShowCatalog] = useState(false)
  const isCatalogOpen = showCatalog ?? localShowCatalog
  const handleToggleCatalog = onToggleCatalog ?? (() => setLocalShowCatalog((v) => !v))
  const { setLevel } = useAsk()
  const today = localDateKey()
  const safeExp = Math.max(0, state.exp ?? 0)
  const levelInfo = calcLevelFromExp(safeExp)
  const remainExp = Math.max(0, levelInfo.nextLevelExp - levelInfo.currentExp)

  // 按未通关优先 -> 未改期优先 -> 最弱能力维度优先，生成今日推荐队列
  const orderedQueue = useMemo(() => {
    const weakestOrder = DIMENSION_META.slice()
      .sort((a, b) => (state.radar_scores[a.key] ?? 0) - (state.radar_scores[b.key] ?? 0))
      .map((d) => d.key)

    const scoreQuest = (q: Quest) => {
      const done = state.completed_quests.includes(q.id)
      const snoozedToday = state.quest_progress[q.id]?.snoozedUntil === today
      const dimRank = Math.min(
        ...q.primaryDimensions.map((d) => {
          const idx = weakestOrder.indexOf(d)
          return idx === -1 ? 9 : idx
        }),
      )
      // 数字越小越靠前：今日改期的排最后，未通关主线排最前
      return (snoozedToday ? 1000 : 0) + (done ? 100 : 0) + (q.type === 'main' ? 0 : 20) + q.order * 0.5 + dimRank * 0.1
    }

    return allQuests.slice().sort((a, b) => scoreQuest(a) - scoreQuest(b))
  }, [allQuests, state.completed_quests, state.quest_progress, state.radar_scores, today])

  const targetCount = ENERGY_OPTIONS.find((e) => e.id === energy)?.count ?? 2
  const todayQuests = orderedQueue.slice(0, targetCount)
  const heroQuest = todayQuests[0] ?? allQuests[0]
  const secondaryQuests = todayQuests.slice(1)

  useEffect(() => {
    if (heroQuest) {
      setLevel({ id: heroQuest.id, title: heroQuest.title })
    }
  }, [heroQuest, setLevel])

  const heroTerms = collectTerms(heroQuest)
  const heroProgress = heroQuest ? state.quest_progress[heroQuest.id] : undefined
  const heroCompleted = heroQuest ? state.completed_quests.includes(heroQuest.id) : false
  const heroRatio = heroQuest ? calcQuestRatio(heroQuest, heroProgress, heroCompleted) : 0
  const hasDraft = Boolean(
    heroProgress &&
      ((heroProgress.checkedSteps?.length ?? 0) > 0 ||
        (heroProgress.solvedPuzzles?.length ?? 0) > 0 ||
        heroProgress.feynmanNote?.trim()),
  )

  return (
    <div className="space-y-6 anim-fade-up">
      {/* 顶部状态栏 + 人文标题区 */}
      <header className="pt-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenProfile}
            title={`当前 ${levelInfo.currentExp}/${levelInfo.nextLevelExp} EXP，再攒 ${remainExp} EXP 升级`}
            className="pill pill-accent text-[11.5px] font-semibold py-1 px-2.5 tabular-nums active:opacity-80"
          >
            Lv.{levelInfo.level} · {safeExp} EXP
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="pill text-[11.5px] py-1 px-2.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  syncStatus === 'synced'
                    ? 'bg-[#6c9a7e]'
                    : syncStatus === 'syncing' || syncStatus === 'connecting'
                      ? 'bg-[#d97757]'
                      : 'bg-[#b5aa9f]'
                }`}
              />
              {syncStatus === 'synced' ? '云端已同步' : syncStatus === 'local' ? '本地缓存' : '同步中'}
            </span>
            <button
              onClick={onOpenPasscode}
              className={`pill text-[11.5px] py-1 px-2.5 ${hasPasscode ? '' : 'pill-accent'}`}
              title="管理 AI 访问口令"
            >
              <KeyRound className="w-3 h-3" />
              {hasPasscode ? '口令已开' : '设口令'}
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] uppercase tracking-[0.14em] text-[#8a7e72] font-medium">
            01 · TODAY&apos;S FOCUS
          </div>
          <h1 className="font-serif-cn text-[27px] font-bold text-[#1f1f1f] leading-tight">
            今日 FDE 学习规划
          </h1>
        </div>

        <p className="text-[13.5px] text-[#8a7e72]">
          {formatChineseDate()}
          {todayFocusMinutes > 0 ? ` · 今日已专注 ${todayFocusMinutes} 分钟` : ' · 轻点文中虚线术语可随时提问'}
        </p>
      </header>

      {/* 今日时长 / 能量胶囊切换器 */}
      <section aria-label="今日能量档位" className="rounded-full bg-[#f3efea] p-1.5 grid grid-cols-3 gap-1">
        {ENERGY_OPTIONS.map((opt) => {
          const active = energy === opt.id
          return (
            <button
              key={opt.id}
              onClick={() => setEnergy(opt.id)}
              className={`rounded-full py-2 px-2 text-center transition-colors duration-300 ${
                active ? 'bg-[#d97757] text-white shadow-[0_4px_14px_rgba(217,119,87,0.25)]' : 'text-[#1f1f1f]'
              }`}
            >
              <div className="text-[13.5px] font-semibold leading-tight">{opt.title}</div>
              <div className={`text-[11.5px] mt-0.5 ${active ? 'text-white/90' : 'text-[#8a7e72]'}`}>
                {opt.sub}
              </div>
            </button>
          )
        })}
      </section>

      {/* 今日聚焦任务队列（切换能量档位时平滑淡入） */}
      <div key={energy} className="space-y-4 stagger">
        {heroQuest && (
          <article className="paper-lg p-5 space-y-4" data-askable>
            <div className="space-y-2.5">
              <h2 className="font-serif-cn text-[20px] font-bold text-[#1f1f1f] leading-snug">
                核心实操：{heroQuest.title.replace(/^第\s*\d+\s*关：|^支线副本：/, '')}
              </h2>

              <div className="flex flex-wrap items-center gap-2">
                <span className={heroCompleted ? 'pill' : 'pill pill-accent'}>
                  <Target className="w-3.5 h-3.5" />
                  {heroCompleted ? '温故强化' : '核心突破'}
                </span>
                <span className="pill">{heroQuest.chapter.split('·')[0]?.trim()}</span>
                {heroProgress?.stuckNote && (
                  <span className="pill">
                    <PauseCircle className="w-3.5 h-3.5" />
                    卡点待解
                  </span>
                )}
              </div>
            </div>

            {/* 柔和赤陶细进度条 */}
            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-[#f3efea] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#d97757] transition-all duration-500"
                  style={{ width: `${heroRatio}%` }}
                />
              </div>
              <div className="text-[12.5px] text-[#8a7e72]">
                预计 {heroQuest.durationMinutes} 分钟 ·{' '}
                {heroProgress?.focusMinutes
                  ? `本关已累计专注 ${heroProgress.focusMinutes} 分钟`
                  : '倒计时已就绪'}
              </div>
            </div>

            {/* 导读正文：支持点词虚线与自由划词提问 */}
            <p className="text-[15px] leading-[1.78] text-[#2f2b28]">
              <TermText text={buildDigestText(heroQuest)} terms={heroTerms} />
            </p>

            {heroProgress?.stuckNote && (
              <div className="rounded-xl bg-[#f3efea] px-3.5 py-2.5 text-[12.5px] text-[#6f645a] leading-relaxed">
                上次记下的卡点：{heroProgress.stuckNote}
              </div>
            )}

            {/* 底部无压迫感操作行 */}
            <div className="pt-1 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1 text-[13px] text-[#8a7e72]">
                <button
                  onClick={() => onOpenStuck(heroQuest)}
                  className="btn-ghost px-3 py-2 text-[13px]"
                >
                  卡住了
                </button>
                <span className="text-[#d8cfc6]">·</span>
                <button
                  onClick={() => onRescheduleQuest(heroQuest)}
                  className="btn-ghost px-3 py-2 text-[13px] inline-flex items-center gap-1"
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  改期
                </button>
              </div>

              <button
                onClick={() => onStartQuest(heroQuest)}
                className="btn-primary px-5 py-2.5 text-[14.5px] shrink-0"
              >
                {heroCompleted ? '再练一遍' : hasDraft ? '继续实操' : '开始实操'}
              </button>
            </div>
          </article>
        )}

        {/* 次要配套任务卡（30m 显示 1 张，60m 显示 2 张） */}
        {secondaryQuests.map((q) => {
          const done = state.completed_quests.includes(q.id)
          const stuck = state.quest_progress[q.id]?.stuckNote
          return (
            <article key={q.id} className="paper p-4 space-y-3" data-askable>
              <div className="space-y-1">
                <h3 className="font-serif-cn text-[16.5px] font-bold text-[#1f1f1f] leading-snug">
                  实操演练：{q.title.replace(/^第\s*\d+\s*关：|^支线副本：/, '')}
                </h3>
                <p className="text-[13px] text-[#8a7e72] line-clamp-2 leading-relaxed">
                  <TermText text={q.subtitle} terms={collectTerms(q)} />
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="pill">
                    <Laptop className="w-3.5 h-3.5" />
                    {q.type === 'main' ? '主线实战' : '专项演练'}
                  </span>
                  <span className="pill">
                    <Clock className="w-3.5 h-3.5" />
                    {q.durationMinutes} min
                  </span>
                  {done && (
                    <span className="pill">
                      <Check className="w-3 h-3" />
                      已通
                    </span>
                  )}
                  {stuck && <span className="pill">卡点待解</span>}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => onRescheduleQuest(q)}
                    className="btn-ghost px-2.5 py-1.5 text-[12.5px]"
                  >
                    改期
                  </button>
                  <button
                    onClick={() => onStartQuest(q)}
                    className="btn-primary px-4 py-2 text-[13.5px]"
                  >
                    开始实操
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      {/* 全部关卡折叠路线图（保留主线 + 支线 + 窗口 1 推送新关卡的随时自选入口） */}
      <section className="pt-1">
        <button
          onClick={handleToggleCatalog}
          className="w-full paper px-4 py-3.5 flex items-center justify-between text-[13.5px] text-[#6f645a]"
        >
          <span>
            全部关卡目录 · 已完成 {state.completed_quests.length}/{allQuests.length} 关
          </span>
          {isCatalogOpen ? (
            <ChevronUp className="w-4 h-4 text-[#8a7e72]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#8a7e72]" />
          )}
        </button>

        {isCatalogOpen && (
          <div className="mt-3 space-y-2.5 anim-fade-up">
            {allQuests.map((q) => {
              const done = state.completed_quests.includes(q.id)
              const prog = state.quest_progress[q.id]
              const snoozed = prog?.snoozedUntil === today
              return (
                <div
                  key={q.id}
                  className="paper px-4 py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11.5px] text-[#8a7e72]">
                        {q.type === 'main' ? '主线' : '支线'} · {q.durationMinutes}m
                      </span>
                      {done && <span className="pill text-[11px] py-0.5 px-2">已完成</span>}
                      {prog?.stuckNote && <span className="pill text-[11px] py-0.5 px-2">卡点待解</span>}
                      {snoozed && <span className="pill text-[11px] py-0.5 px-2">已顺延</span>}
                    </div>
                    <div className="text-[14.5px] font-medium text-[#1f1f1f] truncate">{q.title}</div>
                  </div>
                  <button
                    onClick={() => onStartQuest(q)}
                    className="shrink-0 px-3.5 py-1.5 rounded-full bg-[#f3efea] text-[13px] font-medium text-[#1f1f1f] active:bg-[#e7e0d8]"
                  >
                    {done ? '回顾' : '进入'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
