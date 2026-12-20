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
  status?: number
  detail?: string
  constructor(code: string, detail?: string, status?: number) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'AiError'
    this.code = code
    this.detail = detail
    this.status = status
  }
}

export function friendlyAiError(e: unknown): string {
  if (!(e instanceof AiError) && (e as Error | undefined)?.name === 'AbortError') {
    return 'AI 响应超时，点「重试」再试一次'
  }
  const code = e instanceof AiError ? e.code : 'network'
  switch (code) {
    case 'unauthorized':
      return '访问口令不对或已更换，请到「我的 → 设置」重新输入'
    case 'passcode_not_configured':
      return '云端还没设置访问口令（ACCESS_PASSCODE），先去 Supabase 后台填一下'
    case 'gemini_key_not_configured':
      return '云端还没填 GEMINI_API_KEY，去 Supabase 后台填好就能用'
    case 'timeout':
    case 'upstream_timeout':
      return 'AI 响应超时（上游模型短暂拥堵），点「重试」即可'
    case 'grade_parse_failed':
      return 'AI 点评格式解析失败，点「重试」重新生成'
    case 'gemini_error':
      return e instanceof AiError && e.status
        ? `Gemini 接口繁忙（状态码 ${e.status}），点「重试」再试一次`
        : 'Gemini 暂时没响应，点「重试」再试一次'
    case 'no_passcode':
      return '还没输入访问口令'
    case 'offline':
      return '当前处于离线状态，请检查手机网络后点「重试」'
    case 'not_configured':
      return '云函数地址未配置'
    case 'server':
      return e instanceof AiError && e.status
        ? `云函数响应异常（HTTP ${e.status}），请点「重试」`
        : '云函数响应异常，请稍后重试'
    default:
      return '网络连接中断或请求受阻，请检查网络后点「重试」'
  }
}

/** 剥离可能包裹在 JSON 外层的 ```json 代码块与前后杂文 */
function parseLooseJson<T>(rawText: string): T {
  const stripped = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(stripped) as T
  } catch {
    const start = stripped.indexOf('{')
    const end = stripped.lastIndexOf('}')
    if (start !== -1 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1)) as T
    }
    throw new Error('invalid_json')
  }
}

async function post(body: Record<string, unknown>, passcode = getPasscode(), signal?: AbortSignal) {
  if (!FN_URL) throw new AiError('not_configured')
  if (!passcode) throw new AiError('no_passcode')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    console.error('[ask-gemini] offline before request:', { mode: body.mode })
    throw new AiError('offline', 'navigator.onLine === false')
  }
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
    if (signal?.aborted && signal.reason === 'grade_timeout') {
      console.error('[ask-gemini] request timeout:', { mode: body.mode, reason: signal.reason })
      throw new AiError('timeout', '前端等待点评超时（35s）')
    }
    if ((e as Error)?.name === 'AbortError') throw e
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false
    const code = offlineNow ? 'offline' : 'network'
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[ask-gemini] fetch failed:', { mode: body.mode, code, message: msg, error: e })
    throw new AiError(code, msg)
  }
  if (!res.ok) {
    let code = res.status === 401 ? 'unauthorized' : res.status === 504 ? 'upstream_timeout' : 'server'
    let detail = ''
    let upstreamStatus: number | undefined = res.status
    const rawErr = await res.text().catch(() => '')
    try {
      const data = JSON.parse(rawErr) as { error?: string; detail?: string; raw?: string; status?: number }
      if (data?.error) code = data.error
      detail = data?.detail || data?.raw || ''
      if (typeof data?.status === 'number') upstreamStatus = data.status
    } catch {
      detail = rawErr.slice(0, 200)
    }
    console.error('[ask-gemini] HTTP error:', {
      mode: body.mode,
      httpStatus: res.status,
      upstreamStatus,
      code,
      detail,
    })
    throw new AiError(code, detail, upstreamStatus)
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
  const timer = window.setTimeout(() => ctrl.abort('grade_timeout'), 35000)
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
    const rawText = await res.text()
    try {
      const parsed = parseLooseJson<AiGrade>(rawText)
      if (typeof parsed?.score !== 'number' || typeof parsed?.highlight !== 'string') {
        throw new Error('missing_grade_fields')
      }
      return parsed
    } catch (parseErr) {
      console.error('[ask-gemini] frontend grade JSON parse failed:', {
        error: parseErr,
        raw: rawText.slice(0, 300),
      })
      throw new AiError('grade_parse_failed', rawText.slice(0, 200))
    }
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
