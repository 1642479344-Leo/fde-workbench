import { useMemo } from 'react'
import { Lock, Settings } from 'lucide-react'
import { RadarChart } from './RadarChart'
import {
  calcLevelFromExp,
  localDateKey,
  type DimensionKey,
  type Quest,
  type StudyLog,
  type WorkbenchState,
} from '../types'

interface ProfileViewProps {
  state: WorkbenchState
  allQuests: Quest[]
  logs: StudyLog[]
  firstLogDate: string | null
  syncStatus: 'connecting' | 'synced' | 'syncing' | 'local'
  hasPasscode: boolean
  onOpenSettings: () => void
  onBoostDimension: (dim: DimensionKey) => void
}

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日']

/** 计算当前自然周（周一至周日）的 7 个本地日期对象 */
function getCurrentWeekDates(): Date[] {
  const now = new Date()
  const day = now.getDay() // 0(日) ~ 6(六)
  const diffToMonday = day === 0 ? -6 : 1 - day
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday)
  return Array.from({ length: 7 }, (_, i) => {
    return new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
  })
}

function normalizeModuleTitle(chapter: string, index: number): string {
  const trimmed = chapter.trim()
  if (trimmed.startsWith('第一章')) return '模块一 · 痛点拆解与首个 Agent'
  if (trimmed.startsWith('第二章')) return '模块二 · 前线部署核心方法论'
  if (trimmed.startsWith('支线')) return '专项模块 · 短板补强与商业交付'
  return trimmed || `模块 ${index + 1}`
}

export function ProfileView({
  state,
  allQuests,
  logs,
  firstLogDate,
  syncStatus,
  hasPasscode,
  onOpenSettings,
  onBoostDimension,
}: ProfileViewProps) {
  const todayKey = localDateKey()
  const safeExp = Math.max(0, state.exp ?? 0)
  const levelInfo = calcLevelFromExp(safeExp)
  const expPercent = Math.min(
    100,
    Math.max(0, Math.round((levelInfo.currentExp / levelInfo.nextLevelExp) * 100)),
  )
  const remainExp = Math.max(0, levelInfo.nextLevelExp - levelInfo.currentExp)

  // 1) FDE 进阶第 X 天（按最早日志日期或连续打卡天数兜底）
  const journeyDays = useMemo(() => {
    let fromDate = firstLogDate
    if (!fromDate && logs.length > 0) {
      const oldest = logs[logs.length - 1]?.created_at
      if (oldest) fromDate = oldest
    }
    if (fromDate) {
      const start = new Date(fromDate)
      if (!Number.isNaN(start.getTime())) {
        const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime()
        const [ty, tm, td] = todayKey.split('-').map(Number)
        const nowDay = new Date(ty, tm - 1, td).getTime()
        const diff = Math.floor((nowDay - startDay) / 86400000) + 1
        return Math.max(diff, state.streak_days, 1)
      }
    }
    return Math.max(state.streak_days, 1)
  }, [firstLogDate, logs, state.streak_days, todayKey])

  // 2) 合并 daily_minutes 与旧版历史日志分钟数，让 7 天柱状图与累计时长真实可读
  const mergedDailyMinutes = useMemo(() => {
    const map: Record<string, number> = { ...(state.daily_minutes ?? {}) }

    // 兼容旧版：如果 last_active_date 对应日期尚未写入 daily_minutes，用 today_minutes 回填
    if (state.last_active_date && map[state.last_active_date] == null && state.today_minutes > 0) {
      map[state.last_active_date] = state.today_minutes
    }

    // 兼容历史 study_logs：若某天有通关记录但无分钟数记录，按每条通关日志回填关卡时长
    const logMinutesByDay: Record<string, number> = {}
    for (const l of logs) {
      if (!l.created_at) continue
      if (l.action_type !== 'quest_complete' && l.action_type !== 'difficulty_flag') continue
      const k = localDateKey(new Date(l.created_at))
      const q = allQuests.find((x) => x.id === l.quest_id)
      logMinutesByDay[k] = (logMinutesByDay[k] ?? 0) + (q?.durationMinutes ?? 15)
    }
    for (const [k, mins] of Object.entries(logMinutesByDay)) {
      if (!map[k]) map[k] = mins
    }
    return map
  }, [allQuests, logs, state.daily_minutes, state.last_active_date, state.today_minutes])

  // 累计时长（小时，保留 1 位小数）
  const totalHours = useMemo(() => {
    const sumFromDaily = Object.values(mergedDailyMinutes).reduce((a, b) => a + b, 0)
    const completedEstimate = allQuests
      .filter((q) => state.completed_quests.includes(q.id))
      .reduce((acc, q) => acc + q.durationMinutes, 0)
    const totalMinutes = Math.max(sumFromDaily, completedEstimate)
    return (totalMinutes / 60).toFixed(1)
  }, [allQuests, mergedDailyMinutes, state.completed_quests])

  // 3) 本周 7 天柱状图数据（一 二 三 四 五 六 日）
  const weekStats = useMemo(() => {
    const dates = getCurrentWeekDates()
    const days = dates.map((d, idx) => {
      const key = localDateKey(d)
      const minutes = mergedDailyMinutes[key] ?? 0
      const isToday = key === todayKey
      return {
        key,
        label: WEEK_LABELS[idx],
        minutes,
        isToday,
        checked: minutes > 0,
      }
    })
    const weekTotal = days.reduce((sum, d) => sum + d.minutes, 0)
    const maxMin = Math.max(30, ...days.map((d) => d.minutes))
    return { days, weekTotal, maxMin }
  }, [mergedDailyMinutes, todayKey])

  // 4) 整体学习进度 + 分模块进度（动态按关卡分组计算）
  const progressStats = useMemo(() => {
    const total = Math.max(1, allQuests.length)
    const doneCount = allQuests.filter((q) => state.completed_quests.includes(q.id)).length
    const totalPercent = Math.round((doneCount / total) * 100)

    const groups = new Map<string, { title: string; done: number; total: number }>()
    allQuests.forEach((q) => {
      const groupKey = q.type === 'side' ? '__side__' : q.chapter
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          title: normalizeModuleTitle(q.type === 'side' ? '支线' : q.chapter, groups.size),
          done: 0,
          total: 0,
        })
      }
      const g = groups.get(groupKey)!
      g.total += 1
      if (state.completed_quests.includes(q.id)) g.done += 1
    })

    const modules = Array.from(groups.values()).map((g) => ({
      ...g,
      percent: g.total > 0 ? Math.round((g.done / g.total) * 100) : 0,
    }))

    return { total: allQuests.length, doneCount, totalPercent, modules }
  }, [allQuests, state.completed_quests])

  // 今日是否有新学习提交待晚间校准
  const pendingCalibration = useMemo(() => {
    const hasTodayLog = logs.some(
      (l) => l.created_at && localDateKey(new Date(l.created_at)) === todayKey,
    )
    return hasTodayLog || (mergedDailyMinutes[todayKey] ?? 0) > 0
  }, [logs, mergedDailyMinutes, todayKey])

  return (
    <div className="space-y-5 pt-2 anim-fade-up">
      {/* 1. 顶部档案栏 */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src="./icons/icon-512.png"
            alt="FDE 机器人头像"
            className="w-13 h-13 rounded-[16px] object-cover shadow-[0_6px_20px_rgba(31,31,31,0.06)] shrink-0 bg-[#faf9f5]"
          />
          <div className="min-w-0">
            <h1 className="font-serif-cn text-[22px] font-bold text-[#1f1f1f] leading-tight truncate">
              我的学习档案
            </h1>
            <p className="text-[13px] text-[#8a7e72] mt-0.5 truncate">
              FDE 进阶第 {journeyDays} 天 · 保持节奏
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="打开设置"
          className="w-9 h-9 rounded-full bg-[#f3efea] text-[#6f645a] flex items-center justify-center shrink-0 active:bg-[#e7e0d8]"
        >
          <Settings className="w-4.5 h-4.5" />
        </button>
      </header>

      {/* 2. 等级与经验升级进度卡（直接复用 calcLevelFromExp） */}
      <section className="paper-lg px-5 py-4 space-y-2.5" aria-label="等级与经验进度">
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="font-serif-cn text-[25px] font-bold text-[#d97757] leading-none tabular-nums">
              Lv.{levelInfo.level}
            </span>
            <span className="pill pill-accent text-[12px] font-semibold py-0.5 px-2.5 tabular-nums">
              {safeExp} EXP
            </span>
          </div>
          <span className="text-[12.5px] text-[#6f645a] font-medium tabular-nums shrink-0">
            {levelInfo.currentExp} / {levelInfo.nextLevelExp} EXP
          </span>
        </div>

        <div className="h-2 rounded-full bg-[#f3efea] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#d97757] transition-all duration-500"
            style={{ width: `${expPercent}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[12px] text-[#8a7e72]">
          <span className="tabular-nums">当前等级进度 {expPercent}%</span>
          <span className="text-[#b9613f] font-medium tabular-nums">
            再攒 {remainExp} EXP 升级
          </span>
        </div>
      </section>

      {/* 3. 核心三列统计卡 */}
      <section className="paper-lg p-5">
        <div className="grid grid-cols-3 divide-x divide-[#eee8e0] text-center">
          <div className="px-2 space-y-1">
            <div className="font-serif-cn text-[23px] font-bold text-[#1f1f1f] leading-none tabular-nums">
              {totalHours}
            </div>
            <div className="text-[12px] text-[#8a7e72]">累计时长 (h)</div>
          </div>

          <div className="px-2 space-y-1">
            <div className="font-serif-cn text-[23px] font-bold text-[#1f1f1f] leading-none tabular-nums">
              {progressStats.doneCount}
              <span className="text-[15px] font-normal text-[#8a7e72]">/{progressStats.total}</span>
            </div>
            <div className="text-[12px] text-[#8a7e72]">已通关卡</div>
          </div>

          <div className="px-2 space-y-1">
            <div className="font-serif-cn text-[23px] font-bold text-[#d97757] leading-none tabular-nums">
              {state.streak_days}
            </div>
            <div className="text-[12px] text-[#8a7e72]">连续打卡 (天)</div>
          </div>
        </div>
      </section>

      {/* 3. 每日打卡与专注时长卡（7 天圆角竖向柱状图） */}
      <section className="paper-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif-cn text-[17px] font-bold text-[#1f1f1f]">
            每日打卡与专注时长
          </h2>
          <span className="text-[12.5px] text-[#8a7e72] tabular-nums">
            本周 {weekStats.weekTotal} 分钟
          </span>
        </div>

        <div className="grid grid-cols-7 gap-2 pt-2">
          {weekStats.days.map((d) => {
            const heightPct =
              d.minutes > 0 ? Math.max(20, Math.round((d.minutes / weekStats.maxMin) * 100)) : 10
            const barColor = d.isToday
              ? 'bg-[#d97757]'
              : d.minutes > 0
                ? 'bg-[#ecc3ad]'
                : 'bg-[#f3efea]'

            return (
              <div key={d.key} className="flex flex-col items-center gap-1.5">
                {/* 柱子上方分钟数 */}
                <span
                  className={`text-[11px] tabular-nums ${
                    d.isToday
                      ? 'text-[#d97757] font-semibold'
                      : d.minutes > 0
                        ? 'text-[#6f645a]'
                        : 'text-[#bfb5aa]'
                  }`}
                >
                  {d.minutes > 0 ? `${d.minutes}m` : '0m'}
                </span>

                {/* 竖向圆角柱槽 */}
                <div className="w-full h-[88px] flex items-end justify-center">
                  <div
                    className={`w-[22px] rounded-full transition-all duration-500 ${barColor} ${
                      d.isToday && d.minutes === 0 ? 'opacity-45' : ''
                    }`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>

                {/* 星期标签 */}
                <span
                  className={`text-[12px] ${
                    d.isToday ? 'text-[#1f1f1f] font-semibold' : 'text-[#8a7e72]'
                  }`}
                >
                  {d.label}
                </span>

                {/* 底部极小打卡圆点（实心赤陶 / 空心浅灰） */}
                <span
                  className={
                    d.checked
                      ? 'w-1.5 h-1.5 rounded-full bg-[#d97757]'
                      : 'w-1.5 h-1.5 rounded-full border border-[#cfc6bc]'
                  }
                />
              </div>
            )
          })}
        </div>
      </section>

      {/* 4. 六维能力雷达图卡 */}
      <section className="paper-lg p-5">
        <RadarChart
          scores={state.radar_scores}
          pendingCalibration={pendingCalibration}
          onBoostDimension={onBoostDimension}
        />
      </section>

      {/* 5. 整体学习进度卡（总进度 + 动态分模块进度条） */}
      <section className="paper-lg p-5 space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-serif-cn text-[17px] font-bold text-[#1f1f1f] shrink-0">整体学习进度</h2>
            <span className="text-[12.5px] text-[#8a7e72] tabular-nums text-right">
              总进度 {progressStats.totalPercent}% · 已完成 {progressStats.doneCount}/
              {progressStats.total} 关
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#f3efea] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#d97757] transition-all duration-500"
              style={{ width: `${progressStats.totalPercent}%` }}
            />
          </div>
        </div>

        <div className="h-px bg-[#eee8e0]" />

        <div className="space-y-3">
          {progressStats.modules.map((m) => (
            <div key={m.title} className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px] gap-2">
                <span className="text-[#2f2b28] truncate">{m.title}</span>
                <span className="text-[#8a7e72] tabular-nums shrink-0">
                  {m.done}/{m.total} · {m.percent}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#f3efea] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#ecc3ad] transition-all duration-500"
                  style={{ width: `${m.percent}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 6. 底部极简同步状态胶囊条 */}
      <button
        type="button"
        onClick={onOpenSettings}
        className="w-full paper rounded-full px-4 py-3 flex items-center justify-center gap-2 text-[12.5px] text-[#6f645a] active:opacity-85"
      >
        <span
          className={`w-2 h-2 rounded-full ${
            syncStatus === 'synced' ? 'bg-[#6c9a7e]' : 'bg-[#d97757]'
          }`}
        />
        <Lock className="w-3.5 h-3.5 text-[#8a7e72]" />
        <span>
          {syncStatus === 'synced' ? 'Supabase 云端已同步' : '本地离线保护中'} ·{' '}
          {hasPasscode ? '安全口令已开启' : '点击开启安全口令'}
        </span>
      </button>
    </div>
  )
}
