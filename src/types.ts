export type DimensionKey = 'biz' | 'agent' | 'rag' | 'eng' | 'eval' | 'feynman'

export type RadarScores = Record<DimensionKey, number>

export interface DimensionMeta {
  key: DimensionKey
  label: string
  shortLabel: string
  plainDesc: string
}

export interface VisualFlowStep {
  title: string
  subtitle: string
  tag: string
}

export interface PuzzleQuestion {
  id: string
  scenario: string
  question: string
  options: string[]
  correctIndex: number
  hints: [string, string, string] // 三阶温和向导提示：1线索 -> 2半步思路 -> 3核心拆解
  explanation: string
}

export interface Quest {
  id: string
  type: 'main' | 'side'
  chapter: string
  order: number
  title: string
  subtitle: string
  durationMinutes: number
  expReward: number
  primaryDimensions: DimensionKey[]
  dimensionDeltas: Partial<RadarScores>
  visualFlow: VisualFlowStep[]
  keyPoints: { term: string; plain: string }[]
  puzzles: PuzzleQuestion[]
  feynmanPrompt: string
  feynmanChecklist: string[]
  unlocksCard?: {
    id: string
    title: string
    badge: string
    summary: string
    deliverable: string
  }
}

export interface QuestProgress {
  attempts: Record<string, number>
  solvedPuzzles: string[]
  hintsUsed: Record<string, number>
  feynmanNote: string
  difficulty: 'easy' | 'just_right' | 'hard' | null
  completedAt?: string
  // ---- 2.0 增量字段（全部可选，旧数据不受影响）----
  checkedSteps?: number[]
  stuckNote?: string
  snoozedUntil?: string
  focusMinutes?: number
  aiGrade?: AiGrade
  microReview?: { tag: string; insight: string }
}

export interface AiGrade {
  score: number
  tier: '透彻' | '抓准核心' | '需再补全'
  highlight: string
  gap: string
}

export interface AskNote {
  id: string
  sync_code: string
  level_id: string | null
  selected_text: string | null
  question: string
  answer: string
  is_saved_for_review: boolean
  created_at: string
}

export interface DeliveryCard {
  id: string
  title: string
  badge: string
  summary: string
  deliverable: string
  unlockedAt: string
  feynmanHighlight?: string
}

export interface StudyLog {
  id?: string
  sync_code: string
  quest_id: string
  quest_title: string
  action_type:
    | 'puzzle_pass'
    | 'hint_used'
    | 'feynman_submit'
    | 'quest_complete'
    | 'difficulty_flag'
    // 2.0 新增类型
    | 'micro_review'
    | 'stuck'
    | 'reschedule'
    | 'idea'
  exp_gained: number
  dimension_deltas: Partial<RadarScores>
  note?: string
  created_at?: string
  ai_score?: number | null
  ai_feedback?: AiGrade | null
}

export interface WorkbenchState {
  sync_code: string
  display_name: string
  level: number
  exp: number
  streak_days: number
  last_active_date: string | null
  today_minutes: number
  radar_scores: RadarScores
  completed_quests: string[]
  quest_progress: Record<string, QuestProgress>
  delivery_cards: DeliveryCard[]
  custom_quests: Quest[]
  updated_at: string
  daily_minutes?: Record<string, number> | null
}

export const DIMENSION_META: DimensionMeta[] = [
  { key: 'biz', label: '业务拆解力', shortLabel: '业务拆解', plainDesc: '把模糊需求拆成 AI 能干的具体步骤' },
  { key: 'agent', label: 'Agent 编排', shortLabel: 'Agent编排', plainDesc: '用现成工具把 AI 串起来自动干活' },
  { key: 'rag', label: '知识与提示词', shortLabel: '知识提示词', plainDesc: '喂准资料、写稳指令，不让 AI 胡说' },
  { key: 'eng', label: '工程与部署', shortLabel: '工程部署', plainDesc: 'API 对接、基础代码与上线运行' },
  { key: 'eval', label: '质检与排错', shortLabel: '质检排错', plainDesc: '给 AI 建考卷测稳定性、快速定位问题' },
  { key: 'feynman', label: '费曼与交付', shortLabel: '费曼交付', plainDesc: '用大白话讲清方案价值并稳定交付' },
]

export const DEFAULT_RADAR_SCORES: RadarScores = {
  biz: 55,
  agent: 60,
  rag: 50,
  eng: 25,
  eval: 20,
  feynman: 50,
}

export function createInitialState(syncCode = 'leo-fde-main'): WorkbenchState {
  return {
    sync_code: syncCode,
    display_name: '乐',
    level: 1,
    exp: 0,
    streak_days: 1,
    last_active_date: localDateKey(),
    today_minutes: 0,
    radar_scores: { ...DEFAULT_RADAR_SCORES },
    completed_quests: [],
    quest_progress: {},
    delivery_cards: [],
    custom_quests: [],
    updated_at: new Date().toISOString(),
  }
}

/** 本地时区日期 YYYY-MM-DD（修复旧版用 UTC 导致早上 8 点前算成前一天） */
export function localDateKey(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function calcLevelFromExp(exp: number): { level: number; currentExp: number; nextLevelExp: number } {
  const step = 150
  const level = Math.floor(exp / step) + 1
  return {
    level,
    currentExp: exp % step,
    nextLevelExp: step,
  }
}
