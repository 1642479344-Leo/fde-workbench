import { createClient } from '@supabase/supabase-js'
import { createInitialState, type StudyLog, type WorkbenchState } from '../types'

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
    return raw ? (JSON.parse(raw) as WorkbenchState) : null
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

export async function fetchOrCreateCloudState(syncCode: string): Promise<{
  state: WorkbenchState
  source: 'cloud' | 'local'
}> {
  const local = loadLocalState(syncCode)
  if (!supabase) {
    return { state: local ?? createInitialState(syncCode), source: 'local' }
  }

  const { data, error } = await supabase
    .from('workbench_state')
    .select('*')
    .eq('sync_code', syncCode)
    .maybeSingle()

  if (error) {
    console.warn('Supabase 读取失败，已切换本地兜底:', error.message)
    return { state: local ?? createInitialState(syncCode), source: 'local' }
  }

  if (data) {
    const cloudState = data as WorkbenchState
    saveLocalState(cloudState)
    return { state: cloudState, source: 'cloud' }
  }

  // 云端尚无记录：用本地记录或初始状态创建一条云端存档
  const initial = local ?? createInitialState(syncCode)
  initial.sync_code = syncCode
  initial.updated_at = new Date().toISOString()

  const { error: insertErr } = await supabase
    .from('workbench_state')
    .upsert(initial, { onConflict: 'sync_code' })

  if (insertErr) {
    console.warn('Supabase 初始化写入失败:', insertErr.message)
    return { state: initial, source: 'local' }
  }

  saveLocalState(initial)
  return { state: initial, source: 'cloud' }
}

export async function syncStateToCloud(state: WorkbenchState): Promise<boolean> {
  const next: WorkbenchState = {
    ...state,
    updated_at: new Date().toISOString(),
  }
  saveLocalState(next)

  if (!supabase) return false

  const { error } = await supabase
    .from('workbench_state')
    .upsert(next, { onConflict: 'sync_code' })

  if (error) {
    console.warn('Supabase 同步失败:', error.message)
    return false
  }
  return true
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
  onUpdate: (remoteState: WorkbenchState) => void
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
          saveLocalState(remote)
          onUpdate(remote)
        }
      }
    )
    .subscribe()

  return () => {
    supabase.removeChannel(channel)
  }
}
