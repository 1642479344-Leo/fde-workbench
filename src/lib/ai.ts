// 调用 ask-gemini 云函数的前端封装（只带访问口令，绝不包含任何管理员秘钥）
import type { AiGrade, AskNote } from '../types'

const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  'https://vyllshlayzqdjdmagxog.supabase.co'
const PUBLISHABLE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
  'sb_publishable_w2Qp4rM1mLzkINgSRdWKGA_YPYPtUxE'
const FN_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/ask-gemini` : ''

const PASSCODE_KEY = 'fde_v2_access_passcode'

export function getPasscode(): string {
  return localStorage.getItem(PASSCODE_KEY) ?? ''
}
export function setPasscode(code: string) {
  localStorage.setItem(PASSCODE_KEY, code)
}
export function clearPasscode() {
  localStorage.removeItem(PASSCODE_KEY)
}

export class AiError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

export function friendlyAiError(e: unknown): string {
  const code = e instanceof AiError ? e.code : 'network'
  switch (code) {
    case 'unauthorized':
      return '访问口令不对或已更换，请到「我的 → 设置」重新输入'
    case 'passcode_not_configured':
      return '云端还没设置访问口令（ACCESS_PASSCODE），先去 Supabase 后台填一下'
    case 'gemini_key_not_configured':
      return '云端还没填 GEMINI_API_KEY，去 Supabase 后台填好就能用'
    case 'gemini_error':
      return 'Gemini 暂时没响应，稍后再试一次'
    case 'no_passcode':
      return '还没输入访问口令'
    default:
      return '网络有点不稳，稍后再试'
  }
}

async function post(body: Record<string, unknown>, passcode = getPasscode(), signal?: AbortSignal) {
  if (!FN_URL) throw new AiError('not_configured')
  if (!passcode) throw new AiError('no_passcode')
  let res: Response
  try {
    res = await fetch(FN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: PUBLISHABLE_KEY,
        'x-access-passcode': passcode,
        'x-sync-code': localStorage.getItem('fde_workbench_active_sync_code') || 'leo-fde-main',
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new AiError('network')
  }
  if (!res.ok) {
    let code = res.status === 401 ? 'unauthorized' : 'server'
    try {
      const data = await res.json()
      if (data?.error) code = data.error
    } catch {
      // ignore
    }
    throw new AiError(code)
  }
  return res
}

/** 校验口令：返回 ok / wrong / not_configured / network */
export async function verifyPasscode(code: string): Promise<'ok' | 'wrong' | 'not_configured' | 'network'> {
  try {
    await post({ mode: 'verify' }, code)
    return 'ok'
  } catch (e) {
    if (e instanceof AiError) {
      if (e.code === 'unauthorized') return 'wrong'
      if (e.code === 'passcode_not_configured') return 'not_configured'
    }
    return 'network'
  }
}

export interface ChatTurn {
  role: 'user' | 'model'
  text: string
}

/** 划词 / 追问：流式返回，onChunk 逐段回调 */
export async function streamAsk(
  args: {
    question: string
    selectedText?: string
    levelTitle?: string
    history: ChatTurn[]
  },
  onChunk: (fullText: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const res = await post(
    {
      mode: 'ask',
      question: args.question,
      selected_text: args.selectedText,
      level_title: args.levelTitle,
      history: args.history,
    },
    undefined,
    signal,
  )
  if (!res.body) {
    const t = await res.text()
    onChunk(t)
    return t
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let full = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    full += decoder.decode(value, { stream: true })
    onChunk(full)
  }
  return full
}

export async function gradeAnswer(args: {
  levelTitle: string
  context: string
  keyPoints: string
  question: string
  answer: string
}): Promise<AiGrade> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), 30000)
  try {
    const res = await post(
      {
        mode: 'grade',
        level_title: args.levelTitle,
        context: args.context,
        key_points: args.keyPoints,
        question: args.question,
        answer: args.answer,
      },
      undefined,
      ctrl.signal,
    )
    return (await res.json()) as AiGrade
  } finally {
    window.clearTimeout(timer)
  }
}

export async function saveAskNote(args: {
  levelId?: string
  selectedText?: string
  question: string
  answer: string
}): Promise<AskNote> {
  const res = await post({
    mode: 'save_note',
    level_id: args.levelId,
    selected_text: args.selectedText,
    question: args.question,
    answer: args.answer,
  })
  const data = await res.json()
  return data.note as AskNote
}

export async function listAskNotes(): Promise<AskNote[]> {
  const res = await post({ mode: 'list_notes', limit: 100 })
  const data = await res.json()
  return (data.notes ?? []) as AskNote[]
}
