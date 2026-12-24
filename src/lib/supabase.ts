import { createClient } from '@supabase/supabase-js'
import {
  calcLevelFromExp,
  createInitialState,
  DEFAULT_RADAR_SCORES,
  type DeliveryCard,
  type DimensionKey,
  type Quest,
  type QuestProgress,
  type RadarScores,
  type StudyLog,
  type WorkbenchState,
} from '../types'

const supabaseUrl =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  'https://vyllshlayzqdjdmagxog.supabase.co'
const supabaseKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
  'sb_publishable_w2Qp4rM1mLzkINgSRdWKGA_YPYPtUxE'

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey)

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey)
  : null

const LOCAL_KEY_PREFIX = 'fde_workbench_state_'

export function loadLocalState(syncCode: string): WorkbenchState | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY_PREFIX + syncCode)
    if (!raw) return null
    const parsed = JSON.parse(raw) as WorkbenchState
    if (!parsed || typeof parsed !== 'object' || parsed.sync_code !== syncCode) return null
    return parsed
  } catch {
    return null
  }
}

export function saveLocalState(state: WorkbenchState): void {
  try {
    localStorage.setItem(LOCAL_KEY_PREFIX + state.sync_code, JSON.stringify(state))
  } catch {
    // ignore storage quota errors
  }
}

/** 检测 incoming 是否比 current 明显倒退（经验、等级、已通关卡或交付卡变少） */
export function isStateRegression(current: WorkbenchState, incoming: WorkbenchState): boolean {
  const curExp = current.exp ?? 0
  const incExp = incoming.exp ?? 0
  const curLevel = Math.max(current.level ?? 1, calcLevelFromExp(curExp).level)
  const incLevel = Math.max(incoming.level ?? 1, calcLevelFromExp(incExp).level)
  const curQuests = current.completed_quests?.length ?? 0
  const incQuests = incoming.completed_quests?.length ?? 0
  const curCards = current.delivery_cards?.length ?? 0
  const incCards = incoming.delivery_cards?.length ?? 0

  return incExp < curExp || incLevel < curLevel || incQuests < curQuests || incCards < curCards
}

function normalizeDailyMinutes(s: WorkbenchState): Record<string, number> {
  const map: Record<string, number> = {}
  for (const [day, mins] of Object.entries(s.daily_minutes ?? {})) {
    if (typeof mins === 'number' && mins >= 0) {
      map[day] = mins
    }
  }
  if (s.last_active_date && typeof s.today_minutes === 'number' && s.today_minutes > 0) {
    map[s.last_active_date] = Math.max(map[s.last_active_date] ?? 0, s.today_minutes)
  }
  return map
}

function mergeDeliveryCards(base: DeliveryCard[], incoming: DeliveryCard[]): DeliveryCard[] {
  const byId = new Map<string, DeliveryCard>()
  for (const card of [...(incoming ?? []), ...(base ?? [])]) {
    if (!card?.id) continue
    const existing = byId.get(card.id)
    if (!existing) {
      byId.set(card.id, card)
      continue
    }
    // 保留费曼亮点更丰富或解锁记录更完整的卡片
    const preferCard =
      (card.feynmanHighlight?.length ?? 0) > (existing.feynmanHighlight?.length ?? 0)
        ? card
        : existing
    byId.set(card.id, preferCard)
  }
  return Array.from(byId.values())
}

function mergeCustomQuests(base: Quest[], incoming: Quest[]): Quest[] {
  const byId = new Map<string, Quest>()
  for (const q of [...(base ?? []), ...(incoming ?? [])]) {
    if (q?.id) byId.set(q.id, q)
  }
  return Array.from(byId.values())
}

function mergeQuestProgress(
  baseMap: Record<string, QuestProgress>,
  incomingMap: Record<string, QuestProgress>,
  incomingAuthoritative: boolean,
): Record<string, QuestProgress> {
  const result: Record<string, QuestProgress> = {}
  const allIds = new Set([...Object.keys(baseMap ?? {}), ...Object.keys(incomingMap ?? {})])

  for (const id of allIds) {
    const a = baseMap?.[id]
    const b = incomingMap?.[id]
    if (a && !b) {
      result[id] = a
      continue
    }
    if (!a && b) {
      result[id] = b
      continue
    }
    if (!a || !b) continue

    const primary = incomingAuthoritative ? b : a
    const secondary = incomingAuthoritative ? a : b

    const attempts: Record<string, number> = { ...(secondary.attempts ?? {}) }
    for (const [pid, cnt] of Object.entries(primary.attempts ?? {})) {
      attempts[pid] = Math.max(attempts[pid] ?? 0, cnt ?? 0)
    }

    const hintsUsed: Record<string, number> = { ...(secondary.hintsUsed ?? {}) }
    for (const [pid, cnt] of Object.entries(primary.hintsUsed ?? {})) {
      hintsUsed[pid] = Math.max(hintsUsed[pid] ?? 0, cnt ?? 0)
    }

    const solvedPuzzles = Array.from(
      new Set([...(a.solvedPuzzles ?? []), ...(b.solvedPuzzles ?? [])]),
    )

    const checkedSteps = incomingAuthoritative
      ? (b.checkedSteps ?? a.checkedSteps)
      : Array.from(new Set([...(a.checkedSteps ?? []), ...(b.checkedSteps ?? [])]))

    const feynmanNote =
      (primary.feynmanNote?.trim().length ?? 0) > 0
        ? primary.feynmanNote
        : (secondary.feynmanNote ?? '')

    const focusMinutes = Math.max(a.focusMinutes ?? 0, b.focusMinutes ?? 0)

    result[id] = {
      ...secondary,
      ...primary,
      attempts,
      hintsUsed,
      solvedPuzzles,
      checkedSteps,
      feynmanNote,
      difficulty: primary.difficulty ?? secondary.difficulty ?? null,
      completedAt: a.completedAt ?? b.completedAt,
      focusMinutes: focusMinutes > 0 ? focusMinutes : undefined,
      aiGrade: primary.aiGrade ?? secondary.aiGrade,
      microReview: primary.microReview ?? secondary.microReview,
      // 若 incoming 是最新权威修改（例如用户主动点“已解开”清除卡点），尊重其清除结果；否则保留已有卡点
      stuckNote: incomingAuthoritative ? b.stuckNote : (a.stuckNote ?? b.stuckNote),
      snoozedUntil: incomingAuthoritative ? b.snoozedUntil : (a.snoozedUntil ?? b.snoozedUntil),
    }
  }

  return result
}

/**
 * 防倒退 + 按字段合并：
 * - completed_quests / delivery_cards / custom_quests 取并集（只增不减）
 * - exp / level / streak_days / radar_scores 不允许自动变低
 * - daily_minutes 按日期逐日取 Math.max(base, incoming)
 */
export function mergeWorkbenchStates(
  base: WorkbenchState,
  incoming: WorkbenchState,
): WorkbenchState {
  const incomingRegressed = isStateRegression(base, incoming)
  const incomingAuthoritative = !incomingRegressed

  const mergedExp = Math.max(base.exp ?? 0, incoming.exp ?? 0)
  const mergedLevel = Math.max(
    base.level ?? 1,
    incoming.level ?? 1,
    calcLevelFromExp(mergedExp).level,
  )

  const completedQuests = Array.from(
    new Set([...(base.completed_quests ?? []), ...(incoming.completed_quests ?? [])]),
  )

  const deliveryCards = mergeDeliveryCards(
    base.delivery_cards ?? [],
    incoming.delivery_cards ?? [],
  )

  const customQuests = mergeCustomQuests(base.custom_quests ?? [], incoming.custom_quests ?? [])

  const dimKeys: DimensionKey[] = ['biz', 'agent', 'rag', 'eng', 'eval', 'feynman']
  const radarScores = { ...DEFAULT_RADAR_SCORES } as RadarScores
  for (const k of dimKeys) {
    radarScores[k] = Math.max(
      base.radar_scores?.[k] ?? DEFAULT_RADAR_SCORES[k],
      incoming.radar_scores?.[k] ?? DEFAULT_RADAR_SCORES[k],
    )
  }

  const baseDaily = normalizeDailyMinutes(base)
  const incDaily = normalizeDailyMinutes(incoming)
  const dailyMinutes: Record<string, number> = {}
  for (const day of new Set([...Object.keys(baseDaily), ...Object.keys(incDaily)])) {
    dailyMinutes[day] = Math.max(baseDaily[day] ?? 0, incDaily[day] ?? 0)
  }

  const dates = [base.last_active_date, incoming.last_active_date].filter(
    (d): d is string => Boolean(d),
  )
  dates.sort()
  const latestDate = dates[dates.length - 1] ?? null
  const todayMinutes = latestDate
    ? (dailyMinutes[latestDate] ?? Math.max(base.today_minutes ?? 0, incoming.today_minutes ?? 0))
    : Math.max(base.today_minutes ?? 0, incoming.today_minutes ?? 0)

  const questProgress = mergeQuestProgress(
    base.quest_progress ?? {},
    incoming.quest_progress ?? {},
    incomingAuthoritative,
  )

  const displayName =
    (incomingAuthoritative ? incoming.display_name : base.display_name) ||
    base.display_name ||
    '乐'

  const baseTime = base.updated_at ? Date.parse(base.updated_at) : 0
  const incTime = incoming.updated_at ? Date.parse(incoming.updated_at) : 0
  const updatedAt =
    incTime >= baseTime && incoming.updated_at
      ? incoming.updated_at
      : base.updated_at || new Date().toISOString()

  return {
    sync_code: base.sync_code || incoming.sync_code,
    display_name: displayName,
    level: mergedLevel,
    exp: mergedExp,
    streak_days: Math.max(base.streak_days ?? 1, incoming.streak_days ?? 1),
    last_active_date: latestDate,
    today_minutes: todayMinutes,
    daily_minutes: dailyMinutes,
    radar_scores: radarScores,
    completed_quests: completedQuests,
    quest_progress: questProgress,
    delivery_cards: deliveryCards,
    custom_quests: customQuests,
    updated_at: updatedAt,
  }
}

export async function fetchOrCreateCloudState(syncCode: string): Promise<{
  state: WorkbenchState
  source: 'cloud' | 'local'
  cloudReady: boolean
  errorMessage?: string
}> {
  const local = loadLocalState(syncCode)
  if (!supabase) {
    return {
      state: local ?? createInitialState(syncCode),
      source: 'local',
      cloudReady: false,
    }
  }

  const { data, error } = await supabase
    .from('workbench_state')
    .select('*')
    .eq('sync_code', syncCode)
    .maybeSingle()

  // 弱网或读取失败：绝不盲写覆盖云端，保持 cloudReady=false 只读本地保护模式
  if (error) {
    console.warn('Supabase 读取失败，已进入本地保护模式（禁止覆盖云端）:', error.message)
    return {
      state: local ?? createInitialState(syncCode),
      source: 'local',
      cloudReady: false,
      errorMessage: error.message,
    }
  }

  if (data) {
    const cloudState = data as WorkbenchState
    const merged = local ? mergeWorkbenchStates(cloudState, local) : cloudState
    saveLocalState(merged)
    return { state: merged, source: 'cloud', cloudReady: true }
  }

  // 已成功建连且确认云端尚无此 sync_code 的记录：使用 insert（而非盲目 upsert）安全初始化
  const initial: WorkbenchState = {
    ...(local ?? createInitialState(syncCode)),
    sync_code: syncCode,
    updated_at: new Date().toISOString(),
  }

  const { error: insertErr } = await supabase.from('workbench_state').insert(initial)

  if (insertErr) {
    // 若并发场景下云端刚创建了同行（23505），重新拉取合并，绝不强行覆盖
    if (insertErr.code === '23505') {
      const { data: retryData } = await supabase
        .from('workbench_state')
        .select('*')
        .eq('sync_code', syncCode)
        .maybeSingle()
      if (retryData) {
        const merged = mergeWorkbenchStates(retryData as WorkbenchState, initial)
        saveLocalState(merged)
        return { state: merged, source: 'cloud', cloudReady: true }
      }
    }
    console.warn('Supabase 初始化创建失败，保持本地保护模式:', insertErr.message)
    saveLocalState(initial)
    return {
      state: initial,
      source: 'local',
      cloudReady: false,
      errorMessage: insertErr.message,
    }
  }

  saveLocalState(initial)
  return { state: initial, source: 'cloud', cloudReady: true }
}

export async function syncStateToCloud(
  state: WorkbenchState,
  options?: { allowConfirmedReset?: boolean },
): Promise<{ ok: boolean; state: WorkbenchState }> {
  const cached = loadLocalState(state.sync_code)
  const localSafe =
    !options?.allowConfirmedReset && cached ? mergeWorkbenchStates(cached, state) : state

  const stamped: WorkbenchState = {
    ...localSafe,
    updated_at: new Date().toISOString(),
  }
  saveLocalState(stamped)

  if (!supabase) return { ok: false, state: stamped }

  let payloadToWrite = stamped

  if (!options?.allowConfirmedReset) {
    const { data: remoteRow, error: readErr } = await supabase
      .from('workbench_state')
      .select('*')
      .eq('sync_code', state.sync_code)
      .maybeSingle()

    // 写入前若无法确认云端当前基线，宁可暂存本地，绝不盲目覆盖云端
    if (readErr) {
      console.warn('Supabase 写入前校验读取失败，已暂存本地避免盲写:', readErr.message)
      return { ok: false, state: stamped }
    }

    if (remoteRow) {
      payloadToWrite = {
        ...mergeWorkbenchStates(remoteRow as WorkbenchState, stamped),
        updated_at: new Date().toISOString(),
      }
      saveLocalState(payloadToWrite)
    }
  }

  const { error } = await supabase
    .from('workbench_state')
    .upsert(payloadToWrite, { onConflict: 'sync_code' })

  if (error) {
    console.warn('Supabase 同步被拦截或失败:', error.message)
    return { ok: false, state: payloadToWrite }
  }
  return { ok: true, state: payloadToWrite }
}

export async function recordStudyLog(log: StudyLog): Promise<void> {
  if (!supabase) return
  const { error } = await supabase.from('study_logs').insert(log)
  if (error) {
    console.warn('记录学习日志失败:', error.message)
  }
}

export async function fetchRecentLogs(syncCode: string, limit = 12): Promise<StudyLog[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('study_logs')
    .select('*')
    .eq('sync_code', syncCode)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []
  return data as StudyLog[]
}

/** 最早一条学习日志的时间，用来算「FDE 进阶第 X 天」 */
export async function fetchFirstLogDate(syncCode: string): Promise<string | null> {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('study_logs')
    .select('created_at')
    .eq('sync_code', syncCode)
    .order('created_at', { ascending: true })
    .limit(1)
  if (error || !data || data.length === 0) return null
  return (data[0] as { created_at: string }).created_at
}

export function subscribeToCloudState(
  syncCode: string,
  onUpdate: (remoteState: WorkbenchState) => void,
): () => void {
  if (!supabase) return () => {}

  const channel = supabase
    .channel(`workbench:${syncCode}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'workbench_state',
        filter: `sync_code=eq.${syncCode}`,
      },
      (payload) => {
        if (payload.new && typeof payload.new === 'object' && 'sync_code' in payload.new) {
          const remote = payload.new as WorkbenchState
          const local = loadLocalState(syncCode)
          if (local && isStateRegression(local, remote)) {
            console.warn(
              '[workbench-sync] 已拦截低进度/空状态远端推送，保护本地高进度缓存:',
              { localExp: local.exp, remoteExp: remote.exp },
            )
            const protectedState = mergeWorkbenchStates(local, remote)
            saveLocalState(protectedState)
            onUpdate(protectedState)
            return
          }
          const merged = local ? mergeWorkbenchStates(local, remote) : remote
          saveLocalState(merged)
          onUpdate(merged)
        }
      },
    )
    .subscribe()

  return () => {
    supabase.removeChannel(channel)
  }
}
