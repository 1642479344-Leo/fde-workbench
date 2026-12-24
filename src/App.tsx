import { useEffect, useMemo, useRef, useState } from 'react'
import { BookMarked, Calendar, Lightbulb, User } from 'lucide-react'
import { BUILTIN_QUESTS } from './data/quests'
import { AskLayer } from './components/AskLayer'
import { PlanView } from './components/PlanView'
import { FocusView } from './components/FocusView'
import { ReviewView } from './components/ReviewView'
import { IdeasView } from './components/IdeasView'
import { ProfileView } from './components/ProfileView'
import { SettingsSheet } from './components/SettingsSheet'
import { PasscodeModal } from './components/PasscodeModal'
import { StuckSheet } from './components/StuckSheet'
import { getPasscode } from './lib/ai'
import { usePersistentState } from './lib/persist'
import {
  fetchFirstLogDate,
  fetchOrCreateCloudState,
  fetchRecentLogs,
  loadLocalState,
  mergeWorkbenchStates,
  recordStudyLog,
  saveLocalState,
  subscribeToCloudState,
  syncStateToCloud,
} from './lib/supabase'
import {
  calcLevelFromExp,
  createInitialState,
  localDateKey,
  type AiGrade,
  type DimensionKey,
  type Quest,
  type QuestProgress,
  type StudyLog,
  type WorkbenchState,
} from './types'

export type TabId = 'plan' | 'review' | 'ideas' | 'profile'

const SYNC_CODE_STORAGE_KEY = 'fde_workbench_active_sync_code'
const PASSCODE_SKIP_SESSION_KEY = 'fde_v2_passcode_skipped'

export default function App() {
  const [syncCode, setSyncCode] = useState<string>(
    () => localStorage.getItem(SYNC_CODE_STORAGE_KEY) || 'leo-fde-main',
  )
  // 启动优先读取本机缓存，绝不默认用空白 Lv.1 覆盖开局
  const [state, setState] = useState<WorkbenchState>(
    () => loadLocalState(syncCode) ?? createInitialState(syncCode),
  )
  // 云端加载锁：在 fetchOrCreateCloudState 真正拉回云端数据前，严禁自动向云端写入
  const cloudReadyRef = useRef<boolean>(false)
  const pendingOfflineMinutesRef = useRef<Record<string, number>>({})
  const lastSyncedStampRef = useRef<string>('')
  const [cloudLogs, setCloudLogs] = useState<StudyLog[]>([])
  const [localIdeas, setLocalIdeas] = usePersistentState<StudyLog[]>('local_ideas_backup', [])
  const [firstLogDate, setFirstLogDate] = useState<string | null>(null)
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'synced' | 'syncing' | 'local'>(
    'connecting',
  )

  // 无感断点续学：自动记住所在 Tab 与正在实操的关卡
  const [activeTab, setActiveTab] = usePersistentState<TabId>('active_tab', 'plan')
  const [activeQuestId, setActiveQuestId] = usePersistentState<string | null>(
    'active_quest_id',
    null,
  )

  const [stuckQuestId, setStuckQuestId] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // 托管「全部关卡目录」展开状态：进关卡回顾或切换底部 Tab 后均保持上次手动展开的状态
  const [planCatalogOpen, setPlanCatalogOpen] = useState<boolean>(false)
  const pendingPlanScrollYRef = useRef<number | null>(null)
  const [hasPasscode, setHasPasscode] = useState<boolean>(() => Boolean(getPasscode()))
  const [passcodeOpen, setPasscodeOpen] = useState<boolean>(() => {
    if (getPasscode()) return false
    return !sessionStorage.getItem(PASSCODE_SKIP_SESSION_KEY)
  })
  const [toast, setToast] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur))
    }, 3000)
  }

  // 加载云端存档并订阅实时联动（严格保护现有双核链路 + 防倒退锁）
  useEffect(() => {
    let alive = true
    cloudReadyRef.current = false
    pendingOfflineMinutesRef.current = {}

    fetchOrCreateCloudState(syncCode).then(({ state: loaded, source, cloudReady, errorMessage }) => {
      if (!alive) return
      const pendingDays = { ...pendingOfflineMinutesRef.current }
      pendingOfflineMinutesRef.current = {}

      setState((prev) => {
        const merged = prev.sync_code === syncCode ? mergeWorkbenchStates(loaded, prev) : loaded
        if (Object.keys(pendingDays).length === 0) {
          saveLocalState(merged)
          return merged
        }
        const nextDaily: Record<string, number> = { ...(merged.daily_minutes ?? {}) }
        for (const [day, addMins] of Object.entries(pendingDays)) {
          const cloudDayBase =
            loaded.daily_minutes?.[day] ??
            (loaded.last_active_date === day ? loaded.today_minutes : 0)
          nextDaily[day] = Math.max(nextDaily[day] ?? 0, cloudDayBase + addMins)
        }
        const activeDay = merged.last_active_date ?? localDateKey()
        const withPending: WorkbenchState = {
          ...merged,
          daily_minutes: nextDaily,
          today_minutes: nextDaily[activeDay] ?? merged.today_minutes,
        }
        saveLocalState(withPending)
        return withPending
      })

      cloudReadyRef.current = cloudReady
      setSyncStatus(cloudReady && source === 'cloud' ? 'synced' : 'local')
      if (!cloudReady && errorMessage) {
        showToast('云端暂未连通，已开启本地保护模式（不会覆盖云端进度）')
      }
    })

    fetchRecentLogs(syncCode, 60).then((recent) => {
      if (alive) setCloudLogs(recent)
    })

    fetchFirstLogDate(syncCode).then((firstDate) => {
      if (alive) setFirstLogDate(firstDate)
    })

    const unsubscribe = subscribeToCloudState(syncCode, (remoteState) => {
      if (!alive) return
      setState((prev) => mergeWorkbenchStates(prev, remoteState))
      setSyncStatus('synced')
      if (remoteState.updated_at && remoteState.updated_at !== lastSyncedStampRef.current) {
        showToast('已同步最新云端进度')
      }
    })

    return () => {
      alive = false
      unsubscribe()
    }
  }, [syncCode])

  // 合并云端日志与本地离线灵感兜底，去重后按时间倒序
  const logs = useMemo(() => {
    const seen = new Set<string>()
    const merged: StudyLog[] = []
    for (const item of [...cloudLogs, ...localIdeas]) {
      const sig = `${item.action_type}|${item.created_at ?? ''}|${item.note ?? ''}`
      if (seen.has(sig)) continue
      seen.add(sig)
      merged.push(item)
    }
    return merged.sort((a, b) => {
      const ta = a.created_at ? new Date(a.created_at).getTime() : 0
      const tb = b.created_at ? new Date(b.created_at).getTime() : 0
      return tb - ta
    })
  }, [cloudLogs, localIdeas])

  const allQuests = useMemo(
    () => [...BUILTIN_QUESTS, ...(state.custom_quests ?? [])].sort((a, b) => a.order - b.order),
    [state.custom_quests],
  )

  const activeQuest = useMemo(
    () => (activeQuestId ? allQuests.find((q) => q.id === activeQuestId) ?? null : null),
    [activeQuestId, allQuests],
  )

  const stuckQuest = useMemo(
    () => (stuckQuestId ? allQuests.find((q) => q.id === stuckQuestId) ?? null : null),
    [stuckQuestId, allQuests],
  )

  // 从「学习计划」进入关卡前记住当前滚动位置，退出关卡返回时无感滚回原位
  const handleStartQuestFromPlan = (q: Quest) => {
    pendingPlanScrollYRef.current = window.scrollY || window.pageYOffset || 0
    setActiveQuestId(q.id)
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    })
  }

  useEffect(() => {
    if (activeQuest || activeTab !== 'plan') return
    const savedY = pendingPlanScrollYRef.current
    if (savedY === null) return
    pendingPlanScrollYRef.current = null
    let raf2 = 0
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior })
      })
    })
    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [activeQuest, activeTab])

  // 修复跨天不归零：优先读取 daily_minutes[today]，否则仅当 last_active_date 是今天时才读 today_minutes
  const today = localDateKey()
  const todayFocusMinutes =
    state.daily_minutes?.[today] ?? (state.last_active_date === today ? state.today_minutes : 0)

  const persistState = async (next: WorkbenchState) => {
    setState(next)
    saveLocalState(next)
    // 云端尚未完成首次安全拉取或处于弱网只读保护时，仅存本地，严禁向云端推送
    if (!cloudReadyRef.current) {
      setSyncStatus('local')
      return
    }
    setSyncStatus('syncing')
    const res = await syncStateToCloud(next)
    if (res.ok) {
      lastSyncedStampRef.current = res.state.updated_at
      setState((cur) => mergeWorkbenchStates(cur, res.state))
      setSyncStatus('synced')
    } else {
      setSyncStatus('local')
    }
  }

  const pushLog = (logItem: StudyLog) => {
    setCloudLogs((prev) => [logItem, ...prev])
    void recordStudyLog(logItem)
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

  // 真实专注分钟数实时累加至 today_minutes 与 daily_minutes[today]
  const handleAddFocusMinutes = (deltaMinutes: number) => {
    if (deltaMinutes <= 0) return
    const nowDay = localDateKey()
    if (!cloudReadyRef.current) {
      pendingOfflineMinutesRef.current[nowDay] =
        (pendingOfflineMinutesRef.current[nowDay] ?? 0) + deltaMinutes
    }
    setState((prev) => {
      const isNewDay = prev.last_active_date !== nowDay
      const baseToday = prev.daily_minutes?.[nowDay] ?? (isNewDay ? 0 : prev.today_minutes)
      const nextToday = baseToday + deltaMinutes
      const nextDaily = { ...(prev.daily_minutes ?? {}), [nowDay]: nextToday }
      const next: WorkbenchState = {
        ...prev,
        streak_days: isNewDay ? prev.streak_days + 1 : Math.max(1, prev.streak_days),
        last_active_date: nowDay,
        today_minutes: nextToday,
        daily_minutes: nextDaily,
        updated_at: new Date().toISOString(),
      }
      saveLocalState(next)
      if (cloudReadyRef.current) {
        void syncStateToCloud(next).then((res) => {
          if (res.ok) {
            lastSyncedStampRef.current = res.state.updated_at
            setSyncStatus('synced')
          } else {
            setSyncStatus('local')
          }
        })
      } else {
        setSyncStatus('local')
      }
      return next
    })
  }

  const handleCompleteQuest = (
    quest: Quest,
    progress: QuestProgress,
    extra: {
      sessionFocusMinutes: number
      aiGrade: AiGrade | null
      microTag: string
      microInsight: string
    },
  ) => {
    const alreadyDone = state.completed_quests.includes(quest.id)
    const nowDay = localDateKey()
    const isNewDay = state.last_active_date !== nowDay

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

    const fallbackMinutes = extra.sessionFocusMinutes > 0 ? 0 : quest.durationMinutes
    const baseToday = state.daily_minutes?.[nowDay] ?? (isNewDay ? 0 : state.today_minutes)
    const nextToday = baseToday + fallbackMinutes
    const nextDaily = { ...(state.daily_minutes ?? {}), [nowDay]: nextToday }

    const cleanedProgress: QuestProgress = {
      ...progress,
      snoozedUntil: undefined,
    }

    const nextState: WorkbenchState = {
      ...state,
      level: nextLevel,
      exp: nextExp,
      streak_days: isNewDay ? state.streak_days + 1 : Math.max(1, state.streak_days),
      last_active_date: nowDay,
      today_minutes: nextToday,
      daily_minutes: nextDaily,
      radar_scores: nextRadar,
      completed_quests: alreadyDone
        ? state.completed_quests
        : [...state.completed_quests, quest.id],
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: cleanedProgress,
      },
      delivery_cards: nextCards,
      updated_at: new Date().toISOString(),
    }

    void persistState(nextState)

    // 1) 保留完全兼容窗口 2 的核心通关日志，并附带 ai_score / ai_feedback
    const feynmanSnippet = progress.feynmanNote.slice(0, 120)
    const noteParts = [
      progress.difficulty === 'hard' ? '体感偏吃力（下关自动降难度）' : null,
      `费曼复述：${feynmanSnippet}`,
    ].filter(Boolean)

    pushLog({
      sync_code: state.sync_code,
      quest_id: quest.id,
      quest_title: quest.title,
      action_type: progress.difficulty === 'hard' ? 'difficulty_flag' : 'quest_complete',
      exp_gained: alreadyDone ? 0 : quest.expReward,
      dimension_deltas: alreadyDone ? {} : quest.dimensionDeltas,
      note: noteParts.join(' | '),
      ai_score: extra.aiGrade?.score ?? null,
      ai_feedback: extra.aiGrade ?? null,
      created_at: new Date().toISOString(),
    })

    // 2) 记录微复盘日志
    pushLog({
      sync_code: state.sync_code,
      quest_id: quest.id,
      quest_title: quest.title,
      action_type: 'micro_review',
      exp_gained: 0,
      dimension_deltas: {},
      note: `【${extra.microTag}】${extra.microInsight || '已完成本关实操与费曼复述'}`,
      ai_score: extra.aiGrade?.score ?? null,
      ai_feedback: extra.aiGrade ?? null,
      created_at: new Date().toISOString(),
    })

    setActiveQuestId(null)
    showToast('已温和记录完成并同步至云端')
  }

  const handleSaveStuck = (quest: Quest, note: string) => {
    const prevProg = state.quest_progress[quest.id] ?? {
      attempts: {},
      solvedPuzzles: [],
      hintsUsed: {},
      feynmanNote: '',
      difficulty: null,
    }
    const next: WorkbenchState = {
      ...state,
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: {
          ...prevProg,
          stuckNote: note,
        },
      },
      updated_at: new Date().toISOString(),
    }
    void persistState(next)
    pushLog({
      sync_code: state.sync_code,
      quest_id: quest.id,
      quest_title: quest.title,
      action_type: 'stuck',
      exp_gained: 0,
      dimension_deltas: {},
      note,
      created_at: new Date().toISOString(),
    })
    showToast('已记下卡点，晚间复盘会陪你一起拆解')
  }

  const handleClearStuck = (quest: Quest) => {
    const prevProg = state.quest_progress[quest.id]
    if (!prevProg) return
    const next: WorkbenchState = {
      ...state,
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: {
          ...prevProg,
          stuckNote: undefined,
        },
      },
      updated_at: new Date().toISOString(),
    }
    void persistState(next)
    showToast('太棒了，已将该卡点标记为解开')
  }

  const handleRescheduleQuest = (quest: Quest) => {
    const nowDay = localDateKey()
    const prevProg = state.quest_progress[quest.id] ?? {
      attempts: {},
      solvedPuzzles: [],
      hintsUsed: {},
      feynmanNote: '',
      difficulty: null,
    }
    const next: WorkbenchState = {
      ...state,
      quest_progress: {
        ...state.quest_progress,
        [quest.id]: {
          ...prevProg,
          snoozedUntil: nowDay,
        },
      },
      updated_at: new Date().toISOString(),
    }
    void persistState(next)
    pushLog({
      sync_code: state.sync_code,
      quest_id: quest.id,
      quest_title: quest.title,
      action_type: 'reschedule',
      exp_gained: 0,
      dimension_deltas: {},
      note: '今日顺延改期，保持节奏',
      created_at: new Date().toISOString(),
    })
    showToast('没关系，保持节奏比赶进度更重要')
  }

  const handleSubmitIdea = (tag: string, content: string) => {
    const item: StudyLog = {
      sync_code: state.sync_code,
      quest_id: 'idea-inbox',
      quest_title: tag,
      action_type: 'idea',
      exp_gained: 0,
      dimension_deltas: {},
      note: content,
      created_at: new Date().toISOString(),
    }
    setLocalIdeas((prev) => [item, ...prev.slice(0, 29)])
    pushLog(item)
    showToast('已收好灵感，继续专注当下')
  }

  const handleBoostDimension = (dim: DimensionKey) => {
    const match =
      allQuests.find((q) => q.primaryDimensions.includes(dim) && !state.completed_quests.includes(q.id)) ??
      allQuests.find((q) => q.primaryDimensions.includes(dim))
    if (match) {
      setActiveQuestId(match.id)
    }
  }

  const handleSwitchSyncCode = (raw: string) => {
    const cleaned = raw.trim()
    if (cleaned.length < 3) {
      showToast('同步口令至少需要 3 个字符')
      return
    }
    cloudReadyRef.current = false
    pendingOfflineMinutesRef.current = {}
    localStorage.setItem(SYNC_CODE_STORAGE_KEY, cleaned)
    setState(loadLocalState(cleaned) ?? createInitialState(cleaned))
    setSyncStatus('connecting')
    setSyncCode(cleaned)
    setSettingsOpen(false)
    showToast(`已切换至同步口令：${cleaned}`)
  }

  return (
    <AskLayer showFab={Boolean(activeQuest)} onToast={showToast}>
      <div className="min-h-[100dvh] max-w-[440px] mx-auto px-5">
        {/* 顶部温和毛玻璃 Toast */}
        {toast && (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-[95] glass rounded-full px-4 py-2 text-[13px] text-[#1f1f1f] whitespace-nowrap anim-fade-up"
            style={{ top: 'max(14px, var(--safe-top))' }}
          >
            {toast}
          </div>
        )}

        {/* 沉浸式聚焦执行页 vs 四大 Tab 主视图 */}
        {activeQuest ? (
          <FocusView
            key={activeQuest.id}
            quest={activeQuest}
            initialProgress={state.quest_progress[activeQuest.id]}
            alreadyCompleted={state.completed_quests.includes(activeQuest.id)}
            onBack={() => setActiveQuestId(null)}
            onSaveProgress={(prog) => handleSaveProgress(activeQuest, prog)}
            onAddFocusMinutes={handleAddFocusMinutes}
            onCompleteQuest={(prog, extra) => handleCompleteQuest(activeQuest, prog, extra)}
            onOpenStuck={() => setStuckQuestId(activeQuest.id)}
            onOpenPasscode={() => setPasscodeOpen(true)}
            onToast={showToast}
          />
        ) : (
          <main className="pt-safe page-bottom-space">
            {activeTab === 'plan' && (
              <PlanView
                state={state}
                allQuests={allQuests}
                syncStatus={syncStatus}
                hasPasscode={hasPasscode}
                todayFocusMinutes={todayFocusMinutes}
                showCatalog={planCatalogOpen}
                onToggleCatalog={() => setPlanCatalogOpen((v) => !v)}
                onStartQuest={handleStartQuestFromPlan}
                onOpenStuck={(q) => setStuckQuestId(q.id)}
                onRescheduleQuest={handleRescheduleQuest}
                onOpenPasscode={() => setPasscodeOpen(true)}
                onOpenProfile={() => setActiveTab('profile')}
              />
            )}

            {activeTab === 'review' && (
              <ReviewView
                state={state}
                allQuests={allQuests}
                logs={logs}
                hasPasscode={hasPasscode}
                onStartQuest={(q) => setActiveQuestId(q.id)}
                onClearStuck={handleClearStuck}
                onToast={showToast}
              />
            )}

            {activeTab === 'ideas' && (
              <IdeasView
                logs={logs}
                onSubmitIdea={handleSubmitIdea}
                onToast={showToast}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileView
                state={state}
                allQuests={allQuests}
                logs={logs}
                firstLogDate={firstLogDate}
                syncStatus={syncStatus}
                hasPasscode={hasPasscode}
                onOpenSettings={() => setSettingsOpen(true)}
                onBoostDimension={handleBoostDimension}
              />
            )}
          </main>
        )}

        {/* 底部悬浮毛玻璃 4 Tab 导航栏（聚焦做题时自动收起防误触） */}
        {!activeQuest && (
          <nav
            aria-label="主导航"
            className="fixed inset-x-5 z-40 max-w-[400px] mx-auto tabbar-pos glass rounded-[28px] px-2 py-1.5"
          >
            <div className="grid grid-cols-4 gap-1">
              {[
                { id: 'plan', label: '学习计划', icon: Calendar },
                { id: 'review', label: '复盘沉淀', icon: BookMarked },
                { id: 'ideas', label: '灵感暂存', icon: Lightbulb },
                { id: 'profile', label: '我的', icon: User },
              ].map((item) => {
                const Icon = item.icon
                const active = activeTab === item.id
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id as TabId)}
                    className={`flex flex-col items-center justify-center py-1.5 rounded-[22px] transition-colors ${
                      active ? 'text-[#d97757]' : 'text-[#8a7e72]'
                    }`}
                  >
                    <Icon className="w-5 h-5 stroke-[1.9]" />
                    <span className={`text-[11px] mt-0.5 ${active ? 'font-semibold' : 'font-normal'}`}>
                      {item.label}
                    </span>
                  </button>
                )
              })}
            </div>
          </nav>
        )}

        {/* 无负罪感卡点记录抽屉 */}
        <StuckSheet
          quest={stuckQuest}
          existingNote={stuckQuest ? state.quest_progress[stuckQuest.id]?.stuckNote : undefined}
          onClose={() => setStuckQuestId(null)}
          onSaveStuck={handleSaveStuck}
          onClearStuck={handleClearStuck}
        />

        {/* 设置与安全锁抽屉 */}
        <SettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          state={state}
          allQuests={allQuests}
          hasPasscode={hasPasscode}
          onOpenPasscode={() => setPasscodeOpen(true)}
          onPasscodeCleared={() => setHasPasscode(false)}
          onSwitchSyncCode={handleSwitchSyncCode}
          onImportState={(restored) => void persistState(restored)}
          onToast={showToast}
        />

        {/* 防盗刷安全口令弹窗 */}
        <PasscodeModal
          open={passcodeOpen}
          onClose={() => {
            sessionStorage.setItem(PASSCODE_SKIP_SESSION_KEY, '1')
            setPasscodeOpen(false)
          }}
          onVerified={() => {
            setHasPasscode(Boolean(getPasscode()))
            setPasscodeOpen(false)
            showToast('访问口令已解锁，AI 提问与初评已就绪')
          }}
        />
      </div>
    </AskLayer>
  )
}
