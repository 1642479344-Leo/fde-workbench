import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Map,
  ClipboardCheck,
  Radar,
  FolderArchive,
  Flame,
  Cloud,
  CloudOff,
  CheckCircle2,
  Lock,
  Sparkles,
  Play,
  Download,
  Upload,
  FileText,
  Award,
  RefreshCw,
  Swords,
} from 'lucide-react'
import { BUILTIN_QUESTS } from './data/quests'
import { RadarChart } from './components/RadarChart'
import { QuestModal } from './components/QuestModal'
import {
  fetchOrCreateCloudState,
  fetchRecentLogs,
  isSupabaseConfigured,
  recordStudyLog,
  subscribeToCloudState,
  syncStateToCloud,
} from './lib/supabase'
import {
  calcLevelFromExp,
  createInitialState,
  DIMENSION_META,
  type DimensionKey,
  type Quest,
  type QuestProgress,
  type StudyLog,
  type WorkbenchState,
} from './types'

type TabId = 'map' | 'daily' | 'radar' | 'vault'

const SYNC_CODE_STORAGE_KEY = 'fde_workbench_active_sync_code'

export default function App() {
  const [syncCode, setSyncCode] = useState<string>(
    () => localStorage.getItem(SYNC_CODE_STORAGE_KEY) || 'leo-fde-main'
  )
  const [syncInput, setSyncInput] = useState<string>(syncCode)
  const [state, setState] = useState<WorkbenchState>(() => createInitialState(syncCode))
  const [logs, setLogs] = useState<StudyLog[]>([])
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'synced' | 'syncing' | 'local'>('connecting')
  const [activeTab, setActiveTab] = useState<TabId>('map')
  const [activeQuest, setActiveQuest] = useState<Quest | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2800)
  }

  // 加载云端存档并订阅实时联动
  useEffect(() => {
    let alive = true
    setSyncStatus('connecting')

    fetchOrCreateCloudState(syncCode).then(({ state: loaded, source }) => {
      if (!alive) return
      setState(loaded)
      setSyncStatus(source === 'cloud' ? 'synced' : 'local')
    })

    fetchRecentLogs(syncCode).then((recent) => {
      if (alive) setLogs(recent)
    })

    const unsubscribe = subscribeToCloudState(syncCode, (remoteState) => {
      if (!alive) return
      setState(remoteState)
      setSyncStatus('synced')
      showToast('已从另一台设备自动同步最新进度')
    })

    return () => {
      alive = false
      unsubscribe()
    }
  }, [syncCode])

  const allQuests = useMemo(
    () => [...BUILTIN_QUESTS, ...(state.custom_quests ?? [])].sort((a, b) => a.order - b.order),
    [state.custom_quests]
  )

  const mainQuests = useMemo(() => allQuests.filter((q) => q.type === 'main'), [allQuests])
  const sideQuests = useMemo(() => allQuests.filter((q) => q.type === 'side'), [allQuests])

  const { level, currentExp, nextLevelExp } = calcLevelFromExp(state.exp)
  const dailyPercent = Math.min(100, Math.round((state.today_minutes / 15) * 100))
  const dailyDone = state.today_minutes >= 15

  // 自动推荐今日 15 分钟微任务：优先下一个未通关主线，全通关后推荐最弱维度支线
  const recommendedQuest = useMemo(() => {
    const nextMain = mainQuests.find((q) => !state.completed_quests.includes(q.id))
    if (nextMain) return nextMain

    const weakestDim = DIMENSION_META.slice().sort(
      (a, b) => (state.radar_scores[a.key] ?? 0) - (state.radar_scores[b.key] ?? 0)
    )[0]?.key
    const matchingSide = sideQuests.find((q) => q.primaryDimensions.includes(weakestDim))
    return matchingSide ?? sideQuests[0] ?? mainQuests[0]
  }, [mainQuests, sideQuests, state.completed_quests, state.radar_scores])

  const persistState = async (next: WorkbenchState) => {
    setState(next)
    setSyncStatus('syncing')
    const ok = await syncStateToCloud(next)
    setSyncStatus(ok ? 'synced' : 'local')
  }

  const handleSaveProgress = (quest: Quest, progress: QuestProgress) => {
    const next: WorkbenchState = {
      ...state,
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: progress,
      },
      updated_at: new Date().toISOString(),
    }
    void persistState(next)
  }

  const handleCompleteQuest = (quest: Quest, progress: QuestProgress) => {
    const alreadyDone = state.completed_quests.includes(quest.id)
    const today = new Date().toISOString().slice(0, 10)
    const isNewDay = state.last_active_date !== today

    const nextRadar = { ...state.radar_scores }
    if (!alreadyDone) {
      Object.entries(quest.dimensionDeltas).forEach(([k, delta]) => {
        const key = k as DimensionKey
        nextRadar[key] = Math.min(100, (nextRadar[key] ?? 0) + (delta ?? 0))
      })
    }

    const nextExp = alreadyDone ? state.exp : state.exp + quest.expReward
    const nextLevel = calcLevelFromExp(nextExp).level

    const nextCards = [...(state.delivery_cards ?? [])]
    if (quest.unlocksCard && !nextCards.some((c) => c.id === quest.unlocksCard!.id)) {
      nextCards.unshift({
        ...quest.unlocksCard,
        unlockedAt: new Date().toISOString(),
        feynmanHighlight: progress.feynmanNote.trim(),
      })
    }

    const nextState: WorkbenchState = {
      ...state,
      level: nextLevel,
      exp: nextExp,
      streak_days: isNewDay ? state.streak_days + 1 : Math.max(1, state.streak_days),
      last_active_date: today,
      today_minutes: (isNewDay ? 0 : state.today_minutes) + quest.durationMinutes,
      radar_scores: nextRadar,
      completed_quests: alreadyDone
        ? state.completed_quests
        : [...state.completed_quests, quest.id],
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: progress,
      },
      delivery_cards: nextCards,
      updated_at: new Date().toISOString(),
    }

    void persistState(nextState)

    const logItem: StudyLog = {
      sync_code: state.sync_code,
      quest_id: quest.id,
      quest_title: quest.title,
      action_type: progress.difficulty === 'hard' ? 'difficulty_flag' : 'quest_complete',
      exp_gained: alreadyDone ? 0 : quest.expReward,
      dimension_deltas: alreadyDone ? {} : quest.dimensionDeltas,
      note:
        progress.difficulty === 'hard'
          ? `体感偏吃力（下关自动降难度）| 费曼复述：${progress.feynmanNote.slice(0, 80)}`
          : `费曼复述：${progress.feynmanNote.slice(0, 80)}`,
      created_at: new Date().toISOString(),
    }
    setLogs((prev) => [logItem, ...prev.slice(0, 11)])
    void recordStudyLog(logItem)
  }

  const handleBoostDimension = (dim: DimensionKey) => {
    const match =
      allQuests.find((q) => q.primaryDimensions.includes(dim) && !state.completed_quests.includes(q.id)) ??
      allQuests.find((q) => q.primaryDimensions.includes(dim))
    if (match) {
      setActiveQuest(match)
    }
  }

  const handleSwitchSyncCode = () => {
    const cleaned = syncInput.trim()
    if (cleaned.length < 3) {
      showToast('同步口令至少需要 3 个字符')
      return
    }
    localStorage.setItem(SYNC_CODE_STORAGE_KEY, cleaned)
    setSyncCode(cleaned)
    showToast(`已切换到云端同步口令：${cleaned}`)
  }

  // 一键导出 JSON 完整存档
  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fde-workbench-${state.sync_code}-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast('已导出完整 JSON 存档')
  }

  // 一键导出 Markdown 笔记（直接可放进 Obsidian 04_AI学习/FDE Agent学习/）
  const handleExportMarkdown = () => {
    const today = new Date().toISOString().slice(0, 10)
    const radarLines = DIMENSION_META.map(
      (d) => `- **${d.label}**：${state.radar_scores[d.key] ?? 0} / 100（${d.plainDesc}）`
    ).join('\n')

    const feynmanLines = allQuests
      .filter((q) => state.quest_progress[q.id]?.feynmanNote)
      .map((q) => {
        const p = state.quest_progress[q.id]
        return `### ${q.title}\n- 通关状态：${state.completed_quests.includes(q.id) ? '已通关' : '进行中'}\n- 体感难度：${p.difficulty ?? '未标'}\n- 费曼复述：${p.feynmanNote}\n`
      })
      .join('\n')

    const cardLines = (state.delivery_cards ?? [])
      .map((c) => `- **${c.title}**（${c.badge}）：${c.summary}`)
      .join('\n')

    const md = `---
tags: [FDE, 学习复盘, 工作台导出]
updated_at: "${today}"
sync_code: "${state.sync_code}"
level: ${level}
exp: ${state.exp}
---

# FDE 实战学习进度与成绩单（${today}）

- **当前等级**：Lv.${level} FDE 实战者（${state.exp} EXP）
- **连续学习**：${state.streak_days} 天
- **已完成关卡**：${state.completed_quests.length} / ${allQuests.length}

## 一、六维能力雷达图评分
${radarLines}

## 二、已解锁 FDE 实战交付卡片
${cardLines || '- 暂未解锁（通关第一章即可解锁首张作品卡片）'}

## 三、费曼复述沉淀记录
${feynmanLines || '- 暂无费曼复述记录'}
`

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `FDE学习进度与复盘_${today}.md`
    a.click()
    URL.revokeObjectURL(url)
    showToast('已导出 Obsidian Markdown 复盘笔记')
  }

  // 一键导入 JSON（支持完整存档，或仅导入新关卡数组）
  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result))
        if (Array.isArray(parsed)) {
          // 批量导入新关卡（窗口 1 教研组长导出的关卡包）
          const mergedCustom = [...(state.custom_quests ?? []), ...(parsed as Quest[])]
          void persistState({ ...state, custom_quests: mergedCustom })
          showToast(`已成功导入 ${parsed.length} 个新关卡并同步云端`)
        } else if (parsed && typeof parsed === 'object' && 'radar_scores' in parsed) {
          const restored: WorkbenchState = {
            ...(parsed as WorkbenchState),
            sync_code: state.sync_code,
            updated_at: new Date().toISOString(),
          }
          void persistState(restored)
          showToast('存档导入成功，已同步到云端！')
        } else {
          showToast('JSON 格式不匹配，请确认是工作台导出的文件')
        }
      } catch {
        showToast('读取文件失败，请确认是有效的 JSON 文件')
      } finally {
        e.target.value = ''
      }
    }
    reader.readAsText(file)
  }

  return (
    <div className="min-h-screen flex flex-col max-w-2xl mx-auto px-4 pt-4 pb-28">
      {/* 顶部 Toast 轻提示 */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#3a2a1c]/95 border border-[#f0b354]/70 text-xs text-[#fff4de] shadow-lg backdrop-blur">
          ✦ {toast}
        </div>
      )}

      {/* 顶部角色状态栏（落日琥珀暖棕鎏金风） */}
      <header className="amber-card rounded-3xl p-4 mb-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#f2ba5d] to-[#b56f24] flex items-center justify-center text-[#1f160f] font-black text-sm shadow-[0_0_18px_rgba(232,168,73,0.35)] shrink-0">
              Lv.{level}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold text-[#f7efe4] truncate">
                  {state.display_name} · FDE 实战者
                </span>
              </div>
              <div className="text-[11px] text-[#b9a690] font-mono">
                A 线轻代码交付流 · {currentExp}/{nextLevelExp} EXP
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#e8835a]/15 border border-[#e8835a]/40 text-xs text-[#ffb89c] font-medium">
              <Flame className="w-3.5 h-3.5 text-[#f09354]" />
              <span>{state.streak_days} 天</span>
            </div>

            <button
              onClick={() => setActiveTab('vault')}
              title="查看云端同步状态"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] border transition ${
                syncStatus === 'synced'
                  ? 'bg-[#6bc497]/15 border-[#6bc497]/40 text-[#8fe0b5]'
                  : syncStatus === 'syncing' || syncStatus === 'connecting'
                    ? 'bg-[#e8a849]/15 border-[#e8a849]/40 text-[#f5c36c]'
                    : 'bg-[#3a2d24] border-[#d9a048]/25 text-[#b9a690]'
              }`}
            >
              {syncStatus === 'local' ? (
                <CloudOff className="w-3 h-3" />
              ) : (
                <Cloud className="w-3 h-3" />
              )}
              <span>
                {syncStatus === 'synced'
                  ? '云端同步'
                  : syncStatus === 'syncing'
                    ? '同步中'
                    : syncStatus === 'connecting'
                      ? '连接中'
                      : '本地模式'}
              </span>
            </button>
          </div>
        </div>

        {/* 今日 15 分钟满星保底条 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#cbb8a1]">
              今日 15 分钟满星保底条
              {dailyDone && <span className="ml-1.5 text-[#6bc497] font-semibold">★ 今日已满星</span>}
            </span>
            <span className="font-mono text-[#f5c36c]">
              {state.today_minutes} / 15 分钟 ({dailyPercent}%)
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#1a1410] border border-[#d9a048]/25 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#d48b35] via-[#f0b657] to-[#ffe09c] transition-all duration-500 shadow-[0_0_12px_rgba(240,182,87,0.6)]"
              style={{ width: `${dailyPercent}%` }}
            />
          </div>
        </div>
      </header>

      {/* 主体内容区 */}
      <main className="flex-1 space-y-5">
        {/* TAB 1: 主线地图 + 支线副本 */}
        {activeTab === 'map' && (
          <>
            {/* 主线闯关路线 */}
            <section className="amber-card-active rounded-3xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#e8a849] font-medium tracking-wider">
                    主线推进 · 先跑通首个 Agent 再过渡核心方法论
                  </div>
                  <h2 className="text-base font-bold text-[#f7efe4]">FDE 业务交付主线地图</h2>
                </div>
                <span className="text-xs font-mono text-[#f5c36c]">
                  {mainQuests.filter((q) => state.completed_quests.includes(q.id)).length}/{mainQuests.length} 关
                </span>
              </div>

              <div className="space-y-3">
                {mainQuests.map((q, idx) => {
                  const done = state.completed_quests.includes(q.id)
                  const prevDone = idx === 0 || state.completed_quests.includes(mainQuests[idx - 1].id)
                  const isCurrent = !done && prevDone

                  return (
                    <div key={q.id} className="relative">
                      <button
                        onClick={() => setActiveQuest(q)}
                        className={`w-full text-left rounded-2xl p-3.5 border transition flex items-center justify-between gap-3 ${
                          done
                            ? 'bg-[#222923]/90 border-[#6bc497]/40'
                            : isCurrent
                              ? 'bg-[#38291d] border-[#f0b354] shadow-[0_0_20px_rgba(232,168,73,0.16)]'
                              : 'bg-[#251d17]/80 border-[#d9a048]/20 opacity-85 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`mt-0.5 w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                              done
                                ? 'bg-[#6bc497]/20 border-[#6bc497] text-[#6bc497]'
                                : isCurrent
                                  ? 'bg-[#e8a849]/25 border-[#f5c36c] text-[#f5c36c]'
                                  : 'bg-[#1f1813] border-[#d9a048]/25 text-[#8f7d69]'
                            }`}
                          >
                            {done ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : isCurrent ? (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            ) : (
                              <Lock className="w-3.5 h-3.5" />
                            )}
                          </div>

                          <div className="min-w-0 space-y-0.5">
                            <div className="text-[11px] text-[#b9a690]">{q.chapter}</div>
                            <div className="text-sm font-bold text-[#f7efe4] truncate">{q.title}</div>
                            <div className="text-xs text-[#cbb8a1] line-clamp-1">{q.subtitle}</div>
                          </div>
                        </div>

                        <div className="shrink-0 text-right space-y-1">
                          <div className="text-xs font-mono text-[#f5c36c]">+{q.expReward} EXP</div>
                          <div className="text-[11px] text-[#b9a690]">{q.durationMinutes} 分钟</div>
                        </div>
                      </button>
                    </div>
                  )
                })}
              </div>

              {recommendedQuest && (
                <button
                  onClick={() => setActiveQuest(recommendedQuest)}
                  className="w-full py-3.5 rounded-2xl amber-btn font-bold text-sm flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  继续独立解谜：{recommendedQuest.title}
                </button>
              )}
            </section>

            {/* 紧凑六维雷达图预览 */}
            <section className="amber-card rounded-3xl p-4 sm:p-5">
              <RadarChart scores={state.radar_scores} compact />
              <button
                onClick={() => setActiveTab('radar')}
                className="w-full mt-2 py-2 rounded-xl bg-[#241c16] border border-[#d9a048]/25 text-xs text-[#e8a849] hover:bg-[#e8a849]/10 transition"
              >
                展开强弱项诊断与 FDE 实战作品卡片 →
              </button>
            </section>

            {/* 支线副本 */}
            <section className="amber-card rounded-3xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Swords className="w-4 h-4 text-[#f0b354]" />
                  <h3 className="text-sm font-bold text-[#f7efe4]">支线副本 · 短板专项刷经验</h3>
                </div>
                <span className="text-[11px] text-[#b9a690]">有余力随时刷</span>
              </div>

              <div className="space-y-2.5">
                {sideQuests.map((sq) => {
                  const done = state.completed_quests.includes(sq.id)
                  return (
                    <button
                      key={sq.id}
                      onClick={() => setActiveQuest(sq)}
                      className="w-full text-left rounded-2xl p-3.5 bg-[#251d17] border border-[#d9a048]/25 hover:border-[#f0b354]/60 transition flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#f7efe4] truncate">{sq.title}</span>
                          {done && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#6bc497]/20 text-[#6bc497]">
                              已刷通
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#b9a690] line-clamp-1">{sq.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-xs font-mono px-2.5 py-1 rounded-full bg-[#e8a849]/15 text-[#f5c36c] border border-[#e8a849]/30">
                        +{sq.expReward} EXP
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          </>
        )}

        {/* TAB 2: 每日作业 */}
        {activeTab === 'daily' && (
          <div className="space-y-5">
            {recommendedQuest && (
              <section className="amber-card-active rounded-3xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs px-2.5 py-1 rounded-full bg-[#e8a849]/20 border border-[#f0b354]/50 text-[#f5c36c] font-semibold">
                    今日推荐 · 15 分钟满星作业
                  </span>
                  <span className="text-xs font-mono text-[#f5c36c]">+{recommendedQuest.expReward} EXP</span>
                </div>
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-[#f7efe4]">{recommendedQuest.title}</h2>
                  <p className="text-xs text-[#cbb8a1] leading-relaxed">{recommendedQuest.subtitle}</p>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                  <div className="p-2.5 rounded-xl bg-[#241c16] border border-[#d9a048]/20">
                    <div className="text-[#f5c36c] font-semibold">看图学</div>
                    <div className="text-[#b9a690] mt-0.5">5 分钟</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#241c16] border border-[#d9a048]/20">
                    <div className="text-[#f5c36c] font-semibold">独立解谜</div>
                    <div className="text-[#b9a690] mt-0.5">5 分钟</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#241c16] border border-[#d9a048]/20">
                    <div className="text-[#f5c36c] font-semibold">费曼复述</div>
                    <div className="text-[#b9a690] mt-0.5">5 分钟</div>
                  </div>
                </div>
                <button
                  onClick={() => setActiveQuest(recommendedQuest)}
                  className="w-full py-3.5 rounded-2xl amber-btn font-bold text-sm flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4 fill-current" />
                  立即开始今日作业
                </button>
              </section>
            )}

            {/* 最近学习正反馈记录 */}
            <section className="amber-card rounded-3xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#f7efe4]">最近学习成长记录（云端实时留痕）</h3>
              {logs.length === 0 ? (
                <div className="text-xs text-[#b9a690] py-6 text-center">
                  完成你的第 1 关每日作业后，这里的成长记录和雷达图分数会立刻自动亮起！
                </div>
              ) : (
                <div className="space-y-2.5">
                  {logs.map((log, i) => (
                    <div
                      key={log.id ?? i}
                      className="rounded-xl p-3 bg-[#241c16] border border-[#d9a048]/20 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#f5c36c]">{log.quest_title}</span>
                        <span className="font-mono text-[#6bc497]">+{log.exp_gained} EXP</span>
                      </div>
                      {log.note && <div className="text-[#cbb8a1] leading-relaxed">{log.note}</div>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: 六维能力与实战作品卡片 */}
        {activeTab === 'radar' && (
          <div className="space-y-5">
            <section className="amber-card rounded-3xl p-5">
              <RadarChart scores={state.radar_scores} onBoostDimension={handleBoostDimension} />
            </section>

            {/* 实战作品集卡片墙 */}
            <section className="amber-card rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#f0b354]" />
                  <h3 className="text-sm font-bold text-[#f7efe4]">FDE 实战交付作品卡片</h3>
                </div>
                <span className="text-xs font-mono text-[#b9a690]">
                  已解锁 {state.delivery_cards?.length ?? 0} 张
                </span>
              </div>

              {(state.delivery_cards?.length ?? 0) === 0 ? (
                <div className="rounded-2xl p-4 bg-[#241c16] border border-dashed border-[#d9a048]/30 text-xs text-[#b9a690] text-center leading-relaxed">
                  通关「第一章第 2 关」后，会自动为你铸造第 1 张可展示的 FDE 实战交付卡片，记录你的作品思路与费曼总结！
                </div>
              ) : (
                <div className="space-y-3">
                  {state.delivery_cards.map((card) => (
                    <div
                      key={card.id}
                      className="rounded-2xl p-4 bg-gradient-to-br from-[#3a2b1d] to-[#261d16] border border-[#f0b354]/55 space-y-1.5"
                    >
                      <div className="text-[11px] font-semibold text-[#f5c36c]">✦ {card.badge}</div>
                      <div className="text-sm font-bold text-[#fff5e4]">{card.title}</div>
                      <div className="text-xs text-[#d6c3ad] leading-relaxed">{card.summary}</div>
                      <div className="text-[11px] text-[#e8a849] pt-1">可复用交付物：{card.deliverable}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: 资料库、云端联动与导入导出 */}
        {activeTab === 'vault' && (
          <div className="space-y-5">
            {/* 手机电脑无缝联动配置 */}
            <section className="amber-card-active rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-[#f0b354]" />
                  <h3 className="text-sm font-bold text-[#f7efe4]">手机与电脑 · 云端实时联动</h3>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#6bc497]/15 text-[#6bc497] border border-[#6bc497]/35">
                  {isSupabaseConfigured ? 'Supabase 已接入' : '未配置云端'}
                </span>
              </div>

              <p className="text-xs text-[#cbb8a1] leading-relaxed">
                在你的手机和电脑浏览器里输入<strong>同一个专属同步口令</strong>，所有做题进度、经验值、六维雷达图都会通过 Supabase 云端数据库自动实时同步。
              </p>

              <div className="flex gap-2">
                <input
                  value={syncInput}
                  onChange={(e) => setSyncInput(e.target.value)}
                  placeholder="输入专属同步口令（如 leo-fde-main）"
                  className="flex-1 rounded-xl px-3 py-2.5 bg-[#1b1510] border border-[#d9a048]/35 text-sm text-[#f7efe4] focus:outline-none focus:border-[#f0b354]"
                />
                <button
                  onClick={handleSwitchSyncCode}
                  className="px-4 py-2.5 rounded-xl amber-btn text-xs font-bold flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  联动
                </button>
              </div>
            </section>

            {/* 一键导入 / 导出（打通 Obsidian 共享账本） */}
            <section className="amber-card rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <FolderArchive className="w-4 h-4 text-[#f0b354]" />
                <h3 className="text-sm font-bold text-[#f7efe4]">导入导出 · 打通 Obsidian 共享账本</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  onClick={handleExportMarkdown}
                  className="p-3.5 rounded-2xl bg-[#251d17] border border-[#d9a048]/30 hover:border-[#f0b354] text-left space-y-1 transition"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-[#f5c36c]">
                    <FileText className="w-4 h-4" />
                    导出 Markdown 复盘笔记
                  </div>
                  <div className="text-[11px] text-[#b9a690]">
                    直接放进 Obsidian 的 04_AI学习/FDE Agent学习/ 目录沉淀
                  </div>
                </button>

                <button
                  onClick={handleExportJSON}
                  className="p-3.5 rounded-2xl bg-[#251d17] border border-[#d9a048]/30 hover:border-[#f0b354] text-left space-y-1 transition"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-[#f5c36c]">
                    <Download className="w-4 h-4" />
                    导出完整 JSON 存档
                  </div>
                  <div className="text-[11px] text-[#b9a690]">
                    随时备份全部进度、雷达分与自定义关卡包
                  </div>
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3 rounded-2xl bg-[#251d17] border border-dashed border-[#d9a048]/45 hover:border-[#f0b354] text-xs font-semibold text-[#f5c36c] flex items-center justify-center gap-2 transition"
              >
                <Upload className="w-4 h-4" />
                导入 JSON（恢复存档 / 装入教研窗口新抓的 FDE 关卡包）
              </button>
            </section>
          </div>
        )}
      </main>

      {/* 底部 4 导航栏（手机单手友好） */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-[#1a1410]/92 backdrop-blur-md border-t border-[#d9a048]/25 pb-safe">
        <div className="max-w-2xl mx-auto px-4 pt-2 pb-1 grid grid-cols-4 gap-1">
          {[
            { id: 'map', label: '主线', icon: Map },
            { id: 'daily', label: '作业', icon: ClipboardCheck },
            { id: 'radar', label: '能力', icon: Radar },
            { id: 'vault', label: '资料', icon: FolderArchive },
          ].map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as TabId)}
                className={`flex flex-col items-center justify-center py-1.5 rounded-2xl transition ${
                  active
                    ? 'text-[#f5c36c] bg-[#e8a849]/12'
                    : 'text-[#9e8b76] hover:text-[#f7efe4]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] mt-1 font-medium">{item.label}</span>
              </button>
            )
          })}
        </div>
      </nav>

      {/* 闯关弹窗 */}
      {activeQuest && (
        <QuestModal
          quest={activeQuest}
          initialProgress={state.quest_progress[activeQuest.id]}
          alreadyCompleted={state.completed_quests.includes(activeQuest.id)}
          onClose={() => setActiveQuest(null)}
          onSaveProgress={(prog) => handleSaveProgress(activeQuest, prog)}
          onCompleteQuest={(prog) => handleCompleteQuest(activeQuest, prog)}
        />
      )}
    </div>
  )
}
