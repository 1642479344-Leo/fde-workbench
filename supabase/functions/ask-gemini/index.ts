// FDE 工作台 · ask-gemini 云函数
// 模式：verify（校验访问口令）/ ask（划词追问，流式）/ grade（作业即时初评，结构化 JSON）
//       save_note（存入复盘）/ list_notes（读取已存问答）
// 所有模式都先校验请求头 x-access-passcode，不匹配直接 401，绝不调用 Gemini。
import { createClient } from 'jsr:@supabase/supabase-js@2'

const ALLOWED_ORIGINS = [
  'https://1642479344-leo.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
]

function corsHeaders(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-access-passcode, x-sync-code',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  const len = Math.max(x.length, y.length)
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

function clip(v: unknown, max: number): string {
  return String(v ?? '').slice(0, max)
}

function getServiceKey(): string {
  const dict = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (dict) {
    try {
      const parsed = JSON.parse(dict) as Record<string, string>
      const first = parsed.default ?? Object.values(parsed)[0]
      if (first) return first
    } catch {
      // 忽略，走旧版密钥
    }
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
}

function adminClient() {
  return createClient(Deno.env.get('SUPABASE_URL') ?? '', getServiceKey(), {
    auth: { persistSession: false },
  })
}

// 已下线或对新 Key 必返 404 的旧型号（即使环境变量残留也自动跳过，省去一次无效请求）
const RETIRED_MODELS = new Set(['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'])
// 遇到型号不存在、限流或上游短暂拥堵（503 等）时自动顺延切换备用模型
const FAILOVER_STATUS = new Set([404, 429, 500, 502, 503, 504])
// 同属于 Google 主 Flash 池的型号/别名：若其中一个已超时或 503，跳过其余同池马甲，直接切独立高速池
const PRIMARY_FLASH_POOL = new Set(['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-flash-latest'])
const TTFB_TIMEOUT_MS = 8000

function modelCandidates(): string[] {
  const custom = (Deno.env.get('GEMINI_MODEL') ?? '').trim()
  const activeCustom = custom && !RETIRED_MODELS.has(custom) ? custom : ''
  // 默认优先满血 gemini-3.8-flash；gemini-flash-latest 仅在 3.8 出现 404 时替补；拥堵/超时直切独立池 gemini-flash-lite-latest
  const list = [
    activeCustom,
    'gemini-3.8-flash',
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
  ].filter(Boolean)
  return [...new Set(list)]
}

/** 容错解析 Gemini 点评 JSON：自动剥离 ```json 代码块包裹或前后杂文 */
function parseGradeJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim()
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(stripped) as Record<string, unknown>
  } catch {
    const start = stripped.indexOf('{')
    const end = stripped.lastIndexOf('}')
    if (start !== -1 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1)) as Record<string, unknown>
    }
    throw new Error('invalid_grade_json')
  }
}

const ASK_SYSTEM = `你是用户的 FDE（前线部署工程师）陪学导师，语气温暖、克制、像一位耐心的前辈。
规则：
1. 一律用简体中文，先给准确说法，再用括号补一句大白话。
2. 优先结合真实商业落地场景（客户痛点、MVP、人机协同、上线排错）。
3. 回答精炼：默认 3~6 个短段落或要点，不写客套话，不堆术语。
4. 如果用户要“实操做法”，给出今天就能动手的 1~3 步。`

const GRADE_SYSTEM = `你是 FDE（前线部署工程师）学习教练，负责对学员的作业/费曼复述做“温和但诚实”的即时初评。
评分口径（0~100）：抓住核心概念与业务价值 40 分；讲清实操边界/风险（如人机协同、异常兜底、评测）30 分；表达是否通俗、能讲给外行听 30 分。
分档：>=85 "透彻"；65~84 "抓准核心"；<65 "需再补全"。
亮点与盲区各只写 1 句话（不超过 45 个汉字），盲区要具体指出遗漏的 FDE 实操边界或细节，不要说教。`

type GeminiContent = { role: 'user' | 'model'; parts: { text: string }[] }

async function callGemini(
  apiKey: string,
  body: Record<string, unknown>,
  stream: boolean,
): Promise<Response> {
  let last: Response | null = null
  let primaryPoolCongested = false
  for (const model of modelCandidates()) {
    // 主 Flash 池已超时或 503 时，不再重复排同一个拥堵池的别名，直接落到独立高速池秒回
    if (primaryPoolCongested && PRIMARY_FLASH_POOL.has(model)) {
      continue
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${
      stream ? 'streamGenerateContent?alt=sse' : 'generateContent'
    }`
    const send = async (payload: Record<string, unknown>): Promise<Response | null> => {
      const t0 = Date.now()
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort('ttfb_timeout'), TTFB_TIMEOUT_MS)
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        })
        console.log(`[ask-gemini] model=${model} stream=${stream} status=${res.status} ttfb_ms=${Date.now() - t0}`)
        return res
      } catch (err) {
        console.log(`[ask-gemini] model=${model} stream=${stream} status=fetch_err ttfb_ms=${Date.now() - t0} err=${String(err)}`)
        return null
      } finally {
        clearTimeout(timer)
      }
    }

    let res = await send(body)
    // 首包超时或网络抖动：标记同池拥堵，直接顺延独立备用模型
    if (!res) {
      if (PRIMARY_FLASH_POOL.has(model)) primaryPoolCongested = true
      continue
    }

    // 兼容不支持 thinkingLevel / thinkingConfig 的型号（自动剥离后重试一次）
    if (res.status === 400 && (body.generationConfig as Record<string, unknown> | undefined)?.thinkingConfig) {
      const errText = await res.clone().text().catch(() => '')
      if (/thinking/i.test(errText)) {
        const gen = { ...(body.generationConfig as Record<string, unknown>) }
        delete gen.thinkingConfig
        res = await send({ ...body, generationConfig: gen })
        if (!res) {
          if (PRIMARY_FLASH_POOL.has(model)) primaryPoolCongested = true
          continue
        }
      }
    }
    if (res.ok) return res
    last = res
    if (PRIMARY_FLASH_POOL.has(model) && (res.status === 429 || res.status >= 500)) {
      primaryPoolCongested = true
    }
    // 遇到 404 / 429 / 503 等可恢复错误顺延切换备用模型；401/403 等不可恢复错误直接返回
    if (!FAILOVER_STATUS.has(res.status)) return res
  }
  return (
    last ??
    new Response(JSON.stringify({ error: 'upstream_timeout' }), {
      status: 504,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  )
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin)

  // ① 访问口令校验（防盗刷）
  const expected = Deno.env.get('ACCESS_PASSCODE') ?? ''
  if (!expected) return json({ error: 'passcode_not_configured' }, 500, origin)
  const provided = req.headers.get('x-access-passcode') ?? ''
  if (!provided || !safeEqual(provided, expected)) {
    return json({ error: 'unauthorized' }, 401, origin)
  }

  let payload: Record<string, unknown>
  try {
    payload = await req.json()
  } catch {
    return json({ error: 'bad_json' }, 400, origin)
  }

  const mode = String(payload.mode ?? '')
  const syncCode = clip(req.headers.get('x-sync-code') || payload.sync_code || 'leo-fde-main', 64)

  if (mode === 'verify') return json({ ok: true }, 200, origin)

  // ② 复盘问答存取（ask_notes 仅云函数可读写）
  if (mode === 'save_note') {
    const { data, error } = await adminClient()
      .from('ask_notes')
      .insert({
        sync_code: syncCode,
        level_id: clip(payload.level_id, 80) || null,
        selected_text: clip(payload.selected_text, 2000) || null,
        question: clip(payload.question, 2000),
        answer: clip(payload.answer, 12000),
        is_saved_for_review: true,
      })
      .select()
      .single()
    if (error) return json({ error: error.message }, 500, origin)
    return json({ note: data }, 200, origin)
  }

  if (mode === 'list_notes') {
    const { data, error } = await adminClient()
      .from('ask_notes')
      .select('*')
      .eq('sync_code', syncCode)
      .eq('is_saved_for_review', true)
      .order('created_at', { ascending: false })
      .limit(Math.min(Number(payload.limit) || 50, 200))
    if (error) return json({ error: error.message }, 500, origin)
    return json({ notes: data ?? [] }, 200, origin)
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY') ?? ''
  if (!apiKey) return json({ error: 'gemini_key_not_configured' }, 500, origin)

  // ③ 划词 / 追问：流式纯文本输出
  if (mode === 'ask') {
    const history = Array.isArray(payload.history) ? payload.history.slice(-12) : []
    const contents: GeminiContent[] = history
      .map((m: { role?: string; text?: string }) => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: clip(m.text, 6000) }],
      }))
      .filter((m: GeminiContent) => m.parts[0].text) as GeminiContent[]

    const context = [
      payload.level_title ? `【当前关卡】${clip(payload.level_title, 200)}` : '',
      payload.selected_text ? `【我选中的内容】${clip(payload.selected_text, 1500)}` : '',
      `【我的问题】${clip(payload.question, 2000)}`,
    ]
      .filter(Boolean)
      .join('\n')
    contents.push({ role: 'user', parts: [{ text: context }] })

    const upstream = await callGemini(
      apiKey,
      {
        systemInstruction: { parts: [{ text: ASK_SYSTEM }] },
        contents,
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 1200,
          thinkingConfig: { thinkingLevel: 'low' },
        },
      },
      true,
    )
    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '')
      return json(
        {
          error: upstream.status === 504 ? 'upstream_timeout' : 'gemini_error',
          status: upstream.status,
          detail: detail.slice(0, 400),
        },
        upstream.status === 504 ? 504 : 502,
        origin,
      )
    }

    // 把 Gemini 的 SSE 转成纯文本流，前端直接逐字拼接
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()
    let buffer = ''
    const stream = upstream.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          buffer += decoder.decode(chunk, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''
          for (const line of lines) {
            const t = line.trim()
            if (!t.startsWith('data:')) continue
            try {
              const obj = JSON.parse(t.slice(5).trim())
              const parts = obj?.candidates?.[0]?.content?.parts ?? []
              const text = parts.map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text ?? '')).join('')
              if (text) controller.enqueue(encoder.encode(text))
            } catch {
              // 半截 JSON，忽略
            }
          }
        },
      }),
    )
    return new Response(stream, {
      headers: {
        ...corsHeaders(origin),
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    })
  }

  // ④ 作业即时初评：结构化 JSON
  if (mode === 'grade') {
    const prompt = [
      `【关卡】${clip(payload.level_title, 200)}`,
      payload.context ? `【题目背景】${clip(payload.context, 2500)}` : '',
      payload.key_points ? `【标准核心要点】${clip(payload.key_points, 2500)}` : '',
      payload.question ? `【题目】${clip(payload.question, 1500)}` : '',
      `【学员作答 / 费曼复述】${clip(payload.answer, 4000)}`,
    ]
      .filter(Boolean)
      .join('\n')

    const upstream = await callGemini(
      apiKey,
      {
        systemInstruction: { parts: [{ text: GRADE_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: 'low' },
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              score: { type: 'INTEGER' },
              tier: { type: 'STRING', enum: ['透彻', '抓准核心', '需再补全'] },
              highlight: { type: 'STRING' },
              gap: { type: 'STRING' },
            },
            required: ['score', 'tier', 'highlight', 'gap'],
          },
        },
      },
      false,
    )
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '')
      console.error(`[ask-gemini] grade upstream failed: status=${upstream.status} detail=${detail.slice(0, 300)}`)
      return json(
        {
          error: upstream.status === 504 ? 'upstream_timeout' : 'gemini_error',
          status: upstream.status,
          detail: detail.slice(0, 400),
        },
        upstream.status === 504 ? 504 : 502,
        origin,
      )
    }
    const data = await upstream.json()
    // 过滤掉 thought 思考分片，仅拼接真正输出的 JSON 文本
    const raw = (data?.candidates?.[0]?.content?.parts ?? [])
      .map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text ?? ''))
      .join('')
    try {
      const parsed = parseGradeJson(raw)
      const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)))
      const validTiers = new Set(['透彻', '抓准核心', '需再补全'])
      const tierStr = String(parsed.tier ?? '')
      return json(
        {
          score,
          tier: validTiers.has(tierStr) ? tierStr : score >= 85 ? '透彻' : score >= 65 ? '抓准核心' : '需再补全',
          highlight: clip(parsed.highlight, 120),
          gap: clip(parsed.gap, 120),
        },
        200,
        origin,
      )
    } catch (err) {
      console.error(`[ask-gemini] grade_parse_failed: err=${String(err)} raw=${raw.slice(0, 300)}`)
      return json({ error: 'grade_parse_failed', detail: raw.slice(0, 300) }, 502, origin)
    }
  }

  return json({ error: 'unknown_mode' }, 400, origin)
})
