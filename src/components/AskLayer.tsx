import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ArrowUp, BookmarkCheck, BookmarkPlus, Loader2, MessageCircleQuestion, Sparkles, X } from 'lucide-react'
import { Sheet } from './Sheet'
import { Markdown } from './Markdown'
import { friendlyAiError, saveAskNote, streamAsk, type ChatTurn } from '../lib/ai'
import { readLocal, writeLocal } from '../lib/persist'

interface AskMessage extends ChatTurn {
  id: string
  pending?: boolean
  error?: boolean
  saved?: boolean
  /** 这条 AI 回复对应的用户问题 */
  question?: string
}

interface AskSession {
  open: boolean
  quote: string
  levelId: string
  levelTitle: string
  messages: AskMessage[]
  input: string
}

interface Capsule {
  x: number
  y: number
  quote: string
  source: 'term' | 'selection'
}

interface AskLevel {
  id: string
  title: string
}

interface AskApi {
  openAsk: (opts?: { quote?: string; question?: string; level?: AskLevel | null }) => void
  showTermCapsule: (term: string, el: HTMLElement) => void
  setLevel: (level: AskLevel | null) => void
  activeTerm: string | null
}

const AskCtx = createContext<AskApi | null>(null)

export function useAsk(): AskApi {
  const ctx = useContext(AskCtx)
  if (!ctx) throw new Error('useAsk 必须在 AskLayer 内使用')
  return ctx
}

const QUICK_ASKS = ['用大白话解释', '举个真实商业例子', '给我一步实操做法']

const EMPTY: AskSession = { open: false, quote: '', levelId: '', levelTitle: '', messages: [], input: '' }

const uid = () => Math.random().toString(36).slice(2, 10)

export function AskLayer({
  children,
  showFab,
  onToast,
}: {
  children: ReactNode
  showFab: boolean
  onToast: (msg: string) => void
}) {
  // 抽屉会话整体存到本机：锁屏/杀后台回来还在
  const [session, setSession] = useState<AskSession>(() => {
    const s = readLocal<AskSession>('ask_session', EMPTY)
    return { ...s, messages: s.messages.map((m) => (m.pending ? { ...m, pending: false } : m)) }
  })
  const [capsule, setCapsule] = useState<Capsule | null>(null)
  const [activeTerm, setActiveTerm] = useState<string | null>(null)
  const levelRef = useRef<AskLevel | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session

  useEffect(() => {
    writeLocal('ask_session', session)
  }, [session])

  const setLevel = useCallback((level: AskLevel | null) => {
    levelRef.current = level
  }, [])

  const hideCapsule = useCallback(() => {
    setCapsule(null)
    setActiveTerm(null)
  }, [])

  // ---------- 自由划词：选中文字松手后浮现胶囊 ----------
  useEffect(() => {
    let timer = 0
    const onSel = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const sel = window.getSelection()
        const text = sel?.toString().trim() ?? ''
        if (!sel || sel.rangeCount === 0 || text.length < 2 || text.length > 600) {
          setCapsule((c) => (c?.source === 'selection' ? null : c))
          return
        }
        const node = sel.anchorNode
        const el = node instanceof Element ? node : node?.parentElement
        if (!el?.closest('[data-askable]')) return
        const rect = sel.getRangeAt(0).getBoundingClientRect()
        const vh = window.innerHeight
        // iOS 系统菜单通常在选区上方，胶囊放到选区下方；太靠底部时改放到底部安全区上方
        let y = rect.bottom + 14
        if (y > vh - 170) y = vh - 170
        const x = Math.min(Math.max(rect.left + rect.width / 2, 70), window.innerWidth - 70)
        setActiveTerm(null)
        setCapsule({ x, y, quote: text, source: 'selection' })
      }, 320)
    }
    document.addEventListener('selectionchange', onSel)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onSel)
    }
  }, [])

  // 点击空白处淡出胶囊
  useEffect(() => {
    if (!capsule) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('[data-ask-capsule]') || t.closest('.term')) return
      hideCapsule()
    }
    const onScroll = () => capsule.source === 'term' && hideCapsule()
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [capsule, hideCapsule])

  const showTermCapsule = useCallback((term: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    let y = r.bottom + 10
    if (y > window.innerHeight - 170) y = r.top - 54
    const x = Math.min(Math.max(r.left + r.width / 2, 70), window.innerWidth - 70)
    setActiveTerm(term)
    setCapsule({ x, y, quote: term, source: 'term' })
  }, [])

  const scrollToEnd = () => {
    window.requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
    })
  }

  const send = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q) return
    const s = sessionRef.current
    const history: ChatTurn[] = s.messages
      .filter((m) => !m.error && !m.pending && m.text)
      .map((m) => ({ role: m.role, text: m.text }))
    const userMsg: AskMessage = { id: uid(), role: 'user', text: q }
    const botId = uid()
    const botMsg: AskMessage = { id: botId, role: 'model', text: '', pending: true, question: q }
    setSession((prev) => ({ ...prev, input: '', messages: [...prev.messages, userMsg, botMsg] }))
    scrollToEnd()

    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const patch = (fn: (m: AskMessage) => AskMessage) =>
      setSession((prev) => ({ ...prev, messages: prev.messages.map((m) => (m.id === botId ? fn(m) : m)) }))

    try {
      await streamAsk(
        { question: q, selectedText: s.quote || undefined, levelTitle: s.levelTitle || undefined, history },
        (full) => {
          patch((m) => ({ ...m, text: full }))
          scrollToEnd()
        },
        ctrl.signal,
      )
      patch((m) => ({ ...m, pending: false, text: m.text || '（这次没有生成内容，换个问法试试）' }))
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        patch((m) => ({ ...m, pending: false }))
        return
      }
      patch((m) => ({ ...m, pending: false, error: true, text: friendlyAiError(e) }))
    }
  }, [])

  const openAsk = useCallback(
    (opts?: { quote?: string; question?: string; level?: AskLevel | null }) => {
      const level = opts?.level !== undefined ? opts.level : levelRef.current
      hideCapsule()
      window.getSelection()?.removeAllRanges()
      setSession((prev) => {
        const newQuote = opts?.quote !== undefined ? opts.quote : prev.quote
        const switched = newQuote !== prev.quote || (level?.id ?? '') !== prev.levelId
        return {
          ...prev,
          open: true,
          quote: newQuote,
          levelId: level?.id ?? prev.levelId,
          levelTitle: level?.title ?? prev.levelTitle,
          // 换了新的引用就开启新一轮对话，避免上下文串台
          messages: switched && opts?.quote !== undefined ? [] : prev.messages,
        }
      })
      if (opts?.question) window.setTimeout(() => void send(opts.question!), 60)
    },
    [hideCapsule, send],
  )

  const close = useCallback(() => setSession((prev) => ({ ...prev, open: false })), [])

  const saveNote = async (m: AskMessage) => {
    if (m.saved || m.pending || m.error) return
    try {
      await saveAskNote({
        levelId: session.levelId || undefined,
        selectedText: session.quote || undefined,
        question: m.question ?? '',
        answer: m.text,
      })
      setSession((prev) => ({
        ...prev,
        messages: prev.messages.map((x) => (x.id === m.id ? { ...x, saved: true } : x)),
      }))
    } catch (e) {
      onToast(friendlyAiError(e))
    }
  }

  const api: AskApi = { openAsk, showTermCapsule, setLevel, activeTerm }
  const streaming = session.messages.some((m) => m.pending)

  return (
    <AskCtx.Provider value={api}>
      {children}

      {/* 悬浮小胶囊：✨ 问一下 */}
      {capsule && (
        <button
          data-ask-capsule
          onPointerDown={(e) => {
            // 抢在 iOS 清除选区之前触发
            e.preventDefault()
            openAsk({ quote: capsule.quote })
          }}
          className="fixed z-[70] -translate-x-1/2 glass rounded-full px-4 py-2 text-[14px] font-medium text-[#b9613f] flex items-center gap-1.5 anim-fade-up"
          style={{ left: capsule.x, top: capsule.y }}
        >
          <Sparkles className="w-4 h-4" />
          问一下
        </button>
      )}

      {/* 兜底入口：作业页右下角小按钮（重新点开时保留刚才收起的对话与输入草稿） */}
      {showFab && !session.open && (
        <button
          onClick={() => openAsk()}
          aria-label="自由提问"
          className="fixed z-[45] right-5 glass rounded-full w-12 h-12 flex items-center justify-center text-[#b9613f] anim-fade-in"
          style={{ bottom: 'calc(96px + var(--safe-bottom))' }}
        >
          <MessageCircleQuestion className="w-5 h-5" />
        </button>
      )}

      <Sheet
        open={session.open}
        onClose={close}
        height="63dvh"
        dim={0.06}
        zIndex={80}
        label="提问抽屉"
        header={
          <div className="px-5 pb-2.5">
            {session.quote ? (
              <div className="flex items-start gap-2 rounded-2xl bg-[#f3efea] px-3.5 py-2.5">
                <span className="text-[13px] leading-relaxed text-[#6f645a] line-clamp-3 flex-1">
                  「{session.quote}」
                </span>
                <button
                  type="button"
                  data-no-drag
                  onClick={() => setSession((p) => ({ ...p, quote: '' }))}
                  aria-label="移除引用"
                  className="shrink-0 p-1 -m-0.5 text-[#8a7e72]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="text-[13px] text-[#8a7e72] px-1 pt-0.5">
                自由提问{session.levelTitle ? ` · ${session.levelTitle}` : ''}
              </div>
            )}
          </div>
        }
      >
        {/* 对话区：Flex 内唯一纵向滚动容器，严格隔离 iOS 滚动链 */}
        <div
          ref={listRef}
          data-sheet-scroll
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-2 space-y-4 no-scrollbar"
          style={{
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            touchAction: 'pan-y',
          }}
        >
          {session.messages.length === 0 && (
            <div className="text-[13px] text-[#a1958a] pt-2 leading-relaxed">
              选一个快捷追问，或者直接在下面输入你的问题（手机上可以用输入法的语音转文字）。
            </div>
          )}
          {session.messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="flex justify-end anim-fade-up">
                <div className="max-w-[82%] rounded-2xl rounded-br-md bg-[#f3efea] px-3.5 py-2 text-[14px] leading-relaxed text-[#1f1f1f]">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="anim-fade-up">
                {m.pending && !m.text ? (
                  <div className="flex items-center gap-2 text-[13px] text-[#8a7e72]">
                    <Loader2 className="w-4 h-4 animate-spin" /> 正在思考…
                  </div>
                ) : (
                  <div
                    className={`text-[15px] leading-[1.75] ${m.error ? 'text-[#b9613f]' : 'text-[#2b2724]'}`}
                  >
                    <Markdown text={m.text} />
                  </div>
                )}
                {!m.pending && !m.error && m.text && (
                  <button
                    onClick={() => void saveNote(m)}
                    className={`mt-0.5 inline-flex items-center gap-1 text-[12px] px-2 py-1 -ml-2 rounded-full transition ${
                      m.saved ? 'text-[#b9613f]' : 'text-[#8a7e72] active:bg-[#f3efea]'
                    }`}
                  >
                    {m.saved ? <BookmarkCheck className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                    {m.saved ? '已存入' : '存入复盘'}
                  </button>
                )}
              </div>
            ),
          )}
        </div>

        {/* 快捷追问 + 输入框：非滚动区彻底禁用纵向触摸透传 */}
        <div className="shrink-0 px-4 pt-2 pb-3 space-y-2.5" style={{ touchAction: 'none' }}>
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {QUICK_ASKS.map((q) => (
              <button
                key={q}
                disabled={streaming}
                onClick={() => void send(q)}
                className="shrink-0 pill py-1.5 px-3 text-[13px] disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void send(session.input)
            }}
            className="flex items-center gap-2 rounded-full bg-white/90 pl-4 pr-1.5 py-1.5 shadow-[0_2px_12px_rgba(31,31,31,0.05)]"
          >
            <input
              value={session.input}
              onChange={(e) => setSession((p) => ({ ...p, input: e.target.value }))}
              placeholder="继续追问…"
              enterKeyHint="send"
              className="flex-1 bg-transparent outline-none text-[16px] py-1.5 placeholder:text-[#b5aa9f]"
            />
            <button
              type="submit"
              disabled={!session.input.trim() || streaming}
              aria-label="发送"
              className="w-9 h-9 rounded-full bg-[#d97757] text-white flex items-center justify-center disabled:bg-[#e7ded6]"
            >
              <ArrowUp className="w-4.5 h-4.5" />
            </button>
          </form>
        </div>
      </Sheet>
    </AskCtx.Provider>
  )
}
