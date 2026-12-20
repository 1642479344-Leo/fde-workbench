import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Check,
  Coffee,
  Compass,
  HelpCircle,
  KeyRound,
  Loader2,
  MessageSquareText,
  Play,
  RefreshCw,
  Sparkles,
  Target,
} from 'lucide-react'
import { Sheet } from './Sheet'
import { TermText } from './TermText'
import { useAsk } from './AskLayer'
import { friendlyAiError, getPasscode, gradeAnswer, AiError } from '../lib/ai'
import { removeLocal, usePersistentState } from '../lib/persist'
import { collectTerms } from '../lib/terms'
import type { AiGrade, Quest, QuestProgress } from '../types'

interface FocusViewProps {
  quest: Quest
  initialProgress?: QuestProgress
  alreadyCompleted: boolean
  onBack: () => void
  onSaveProgress: (progress: QuestProgress) => void
  onAddFocusMinutes: (deltaMinutes: number) => void
  onCompleteQuest: (
    progress: QuestProgress,
    extra: { sessionFocusMinutes: number; aiGrade: AiGrade | null; microTag: string; microInsight: string },
  ) => void
  onOpenStuck: () => void
  onOpenPasscode: () => void
  onToast: (msg: string) => void
}

const EMPTY_PROGRESS: QuestProgress = {
  attempts: {},
  solvedPuzzles: [],
  hintsUsed: {},
  feynmanNote: '',
  difficulty: null,
  checkedSteps: [],
}

const MICRO_TAGS = ['实操跑通', '似懂非懂', '有新启发'] as const

function formatMMSS(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function FocusView({
  quest,
  initialProgress,
  alreadyCompleted,
  onBack,
  onSaveProgress,
  onAddFocusMinutes,
  onCompleteQuest,
  onOpenStuck,
  onOpenPasscode,
  onToast,
}: FocusViewProps) {
  const { openAsk, setLevel } = useAsk()
  const terms = useMemo(() => collectTerms(quest), [quest])

  useEffect(() => {
    setLevel({ id: quest.id, title: quest.title })
  }, [quest.id, quest.title, setLevel])

  // ---------- 无感断点续学：答题选项、费曼草稿、步骤勾选、微复盘草稿、秒表全部持久化 ----------
  const [progress, setProgress] = useState<QuestProgress>(() => ({
    ...EMPTY_PROGRESS,
    ...initialProgress,
  }))
  const [feynmanDraft, setFeynmanDraft] = usePersistentState<string>(
    `draft_feynman_${quest.id}`,
    initialProgress?.feynmanNote ?? '',
  )
  const [selectedOptions, setSelectedOptions] = usePersistentState<Record<string, number>>(
    `draft_opts_${quest.id}`,
    {},
  )
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({})

  // 安静专注计时器（按秒跳动，每满 1 分钟自动入账当日打卡时长）
  const baseSeconds = (initialProgress?.focusMinutes ?? 0) * 60
  const [elapsedSec, setElapsedSec] = usePersistentState<number>(`timer_sec_${quest.id}`, baseSeconds)
  const [flushedMin, setFlushedMin] = usePersistentState<number>(
    `timer_flushed_${quest.id}`,
    initialProgress?.focusMinutes ?? 0,
  )
  const [running, setRunning] = useState(true)
  const sessionAddedMinRef = useRef(0)

  // 微复盘与 AI 初评抽屉状态
  const [reviewOpen, setReviewOpen] = useState(false)
  const [grading, setGrading] = useState(false)
  const [aiGrade, setAiGrade] = useState<AiGrade | null>(initialProgress?.aiGrade ?? null)
  const [gradeNotice, setGradeNotice] = useState<string | null>(null)
  const [microTag, setMicroTag] = usePersistentState<string>(
    `draft_micro_tag_${quest.id}`,
    initialProgress?.microReview?.tag ?? '实操跑通',
  )
  const [microInsight, setMicroInsight] = usePersistentState<string>(
    `draft_micro_insight_${quest.id}`,
    initialProgress?.microReview?.insight ?? '',
  )

  const puzzleSectionRef = useRef<HTMLElement | null>(null)
  const feynmanSectionRef = useRef<HTMLElement | null>(null)

  // 秒表计时 + 切后台自动暂停，防止锁屏虚增时长
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') setRunning(false)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(id)
  }, [running, setElapsedSec])

  // 每累计满整分钟，自动同步进当日专注时长
  const flushFocusDelta = useCallback(
    (secNow: number) => {
      const totalMin = Math.floor(secNow / 60)
      if (totalMin > flushedMin) {
        const delta = totalMin - flushedMin
        setFlushedMin(totalMin)
        sessionAddedMinRef.current += delta
        onAddFocusMinutes(delta)
      }
    },
    [flushedMin, onAddFocusMinutes, setFlushedMin],
  )

  useEffect(() => {
    flushFocusDelta(elapsedSec)
  }, [elapsedSec, flushFocusDelta])

  const syncProgress = (patch: Partial<QuestProgress>) => {
    const next: QuestProgress = {
      ...progress,
      ...patch,
      feynmanNote: patch.feynmanNote ?? feynmanDraft,
      focusMinutes: Math.max(progress.focusMinutes ?? 0, Math.floor(elapsedSec / 60)),
    }
    setProgress(next)
    onSaveProgress(next)
  }

  // 费曼草稿防抖同步到 progress，保证跨设备也不丢
  useEffect(() => {
    if (feynmanDraft === progress.feynmanNote) return
    const t = window.setTimeout(() => {
      const next: QuestProgress = { ...progress, feynmanNote: feynmanDraft }
      setProgress(next)
      onSaveProgress(next)
    }, 900)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feynmanDraft])

  const toggleStep = (idx: number) => {
    const current = progress.checkedSteps ?? []
    const nextSteps = current.includes(idx) ? current.filter((i) => i !== idx) : [...current, idx]
    syncProgress({ checkedSteps: nextSteps })
  }

  const handleCheckAnswer = (puzzleId: string, optionIdx: number, correctIdx: number, explanation: string) => {
    setSelectedOptions((prev) => ({ ...prev, [puzzleId]: optionIdx }))
    const nextAttempts = (progress.attempts[puzzleId] ?? 0) + 1

    if (optionIdx === correctIdx) {
      const solved = progress.solvedPuzzles.includes(puzzleId)
        ? progress.solvedPuzzles
        : [...progress.solvedPuzzles, puzzleId]
      syncProgress({
        attempts: { ...progress.attempts, [puzzleId]: nextAttempts },
        solvedPuzzles: solved,
      })
      setFeedback((prev) => ({
        ...prev,
        [puzzleId]: { ok: true, msg: explanation },
      }))
    } else {
      syncProgress({
        attempts: { ...progress.attempts, [puzzleId]: nextAttempts },
      })
      setFeedback((prev) => ({
        ...prev,
        [puzzleId]: {
          ok: false,
          msg:
            nextAttempts >= 2
              ? '思路差最后半步，不急；可以点下方「查看温和线索」拿一条提示。'
              : '还没完全扣准边界，回头看看上方拆解要点，换个角度再选一次。',
        },
      }))
    }
  }

  const handleAskHint = (puzzleId: string) => {
    const stage = progress.hintsUsed[puzzleId] ?? 0
    if (stage >= 3) return
    syncProgress({ hintsUsed: { ...progress.hintsUsed, [puzzleId]: stage + 1 } })
  }

  const allPuzzlesSolved = quest.puzzles.every((p) => progress.solvedPuzzles.includes(p.id))
  const feynmanReady = feynmanDraft.trim().length >= 6

  // 调用云函数对费曼复述做即时初评
  const triggerAiGrade = useCallback(async () => {
    if (!getPasscode()) {
      setGradeNotice('尚未填入访问口令，AI 即时初评暂未开启；你可先输入口令，或直接完成微复盘打卡。')
      return
    }
    setGrading(true)
    setGradeNotice(null)
    try {
      const context = quest.visualFlow.map((v) => `${v.title}：${v.subtitle}`).join('\n')
      const keyPoints = [
        ...quest.keyPoints.map((k) => `${k.term}：${k.plain}`),
        ...quest.feynmanChecklist.map((c) => `自查要点：${c}`),
      ].join('\n')
      const res = await gradeAnswer({
        levelTitle: quest.title,
        context,
        keyPoints,
        question: quest.feynmanPrompt,
        answer: feynmanDraft.trim(),
      })
      setAiGrade(res)
      syncProgress({ aiGrade: res, feynmanNote: feynmanDraft.trim() })
    } catch (e) {
      console.error('[FocusView.triggerAiGrade] AI 点评请求失败:', {
        questId: quest.id,
        code: e instanceof AiError ? e.code : (e as Error | undefined)?.name,
        status: e instanceof AiError ? e.status : undefined,
        detail: e instanceof AiError ? e.detail : e instanceof Error ? e.message : String(e),
        rawError: e,
      })
      if (e instanceof AiError && e.code === 'unauthorized') {
        setGradeNotice('访问口令不对或已更换，请到「我的 → 设置」重设口令后再点「重试」。')
      } else {
        setGradeNotice(`${friendlyAiError(e)}（不影响你先完成微复盘同步进度）`)
      }
    } finally {
      setGrading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feynmanDraft, quest])

  const handleClickPrimarySubmit = () => {
    if (!allPuzzlesSolved) {
      onToast('先把上面的实战选择题解开，就能进入点评与微复盘')
      puzzleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    if (!feynmanReady) {
      onToast('用大白话写下至少一句话的费曼复述吧（可用输入法语音说）')
      feynmanSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setRunning(false)
    flushFocusDelta(elapsedSec)
    setReviewOpen(true)
    void triggerAiGrade()
  }

  const handleConfirmComplete = () => {
    flushFocusDelta(elapsedSec)
    const totalFocusMin = Math.max(1, Math.floor(elapsedSec / 60))
    const finalProgress: QuestProgress = {
      ...progress,
      feynmanNote: feynmanDraft.trim(),
      difficulty: progress.difficulty ?? 'just_right',
      completedAt: new Date().toISOString(),
      focusMinutes: totalFocusMin,
      aiGrade: aiGrade ?? progress.aiGrade,
      microReview: { tag: microTag, insight: microInsight.trim() },
    }
    onCompleteQuest(finalProgress, {
      sessionFocusMinutes: sessionAddedMinRef.current,
      aiGrade,
      microTag,
      microInsight: microInsight.trim(),
    })
    // 提交完成后自动清理本关半截草稿缓存
    removeLocal(`draft_feynman_${quest.id}`)
    removeLocal(`draft_opts_${quest.id}`)
    removeLocal(`draft_micro_tag_${quest.id}`)
    removeLocal(`draft_micro_insight_${quest.id}`)
    setReviewOpen(false)
  }

  const handleBack = () => {
    flushFocusDelta(elapsedSec)
    syncProgress({ feynmanNote: feynmanDraft })
    onBack()
  }

  const targetMMSS = `${String(quest.durationMinutes).padStart(2, '0')}:00`

  return (
    <div className="min-h-[100dvh] pb-[calc(164px+var(--safe-bottom))] anim-fade-up">
      {/* 顶部毛玻璃吸顶栏：返回 + 安静计时器 + 开始/暂停 */}
      <div className="sticky top-0 z-30 pt-safe pb-2 bg-gradient-to-b from-[#faf9f5] via-[#faf9f5]/90 to-transparent">
        <div className="glass rounded-full px-3 py-2 flex items-center justify-between gap-2">
          <button
            onClick={handleBack}
            className="inline-flex items-center gap-1 text-[13px] text-[#6f645a] px-2 py-1 rounded-full whitespace-nowrap shrink-0 active:bg-[#f3efea]"
          >
            <ArrowLeft className="w-4 h-4" />
            返回计划
          </button>

          <div className="inline-flex items-center gap-1.5 text-[12.5px] text-[#6f645a] tabular-nums whitespace-nowrap truncate">
            <Target className="w-3.5 h-3.5 text-[#d97757] shrink-0" />
            <span className="truncate">
              {running ? '聚焦' : '暂停'} · {formatMMSS(elapsedSec)} / {targetMMSS}
            </span>
          </div>

          <button
            onClick={() => setRunning((r) => !r)}
            className="pill py-1 px-2.5 text-[12px] font-medium text-[#6f645a] whitespace-nowrap shrink-0 active:bg-[#e7e0d8]"
          >
            {running ? (
              <>
                <Coffee className="w-3.5 h-3.5 text-[#8a7e72]" />
                暂停
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-[#d97757]" />
                继续
              </>
            )}
          </button>
        </div>
      </div>

      {/* 主体内容区（全程支持点词虚线 + 自由划词提问） */}
      <div className="mt-3 space-y-5" data-askable>
        {/* 关卡衬线标题 */}
        <header className="space-y-1.5 px-0.5">
          <div className="text-[12px] text-[#8a7e72]">{quest.chapter}</div>
          <h1 className="font-serif-cn text-[22px] font-bold text-[#1f1f1f] leading-snug">
            {quest.title}
          </h1>
          <p className="text-[14px] text-[#6f645a] leading-relaxed">
            <TermText text={quest.subtitle} terms={terms} />
          </p>
        </header>

        {/* 卡片 1：实战拆解阅读 + 实操步骤勾选 */}
        <section className="paper-lg p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[#1f1f1f]">
            <BookOpen className="w-4 h-4 text-[#d97757]" />
            <span>实战案例阅读与拆解</span>
          </div>

          <div className="space-y-3 text-[15px] leading-[1.78] text-[#2b2724]">
            {quest.keyPoints.map((kp) => (
              <p key={kp.term}>
                <strong className="font-semibold text-[#1f1f1f]">
                  <TermText text={kp.term} terms={terms} />：
                </strong>
                <TermText text={kp.plain} terms={terms} />
              </p>
            ))}
          </div>

          <div className="h-px bg-[#eee8e0]" />

          {/* 实操步骤勾选 */}
          <div className="space-y-2.5">
            <div className="text-[12.5px] text-[#8a7e72]">
              实操核对步骤（跟着一步步走，做完打勾）
            </div>
            {quest.visualFlow.map((step, idx) => {
              const checked = (progress.checkedSteps ?? []).includes(idx)
              return (
                <div
                  key={step.title}
                  role="checkbox"
                  aria-checked={checked}
                  tabIndex={0}
                  onClick={() => toggleStep(idx)}
                  onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && toggleStep(idx)}
                  className="flex items-start gap-3 py-1.5 cursor-pointer select-none"
                >
                  <span
                    className={`mt-0.5 w-5 h-5 rounded-[6px] flex items-center justify-center shrink-0 transition-colors ${
                      checked
                        ? 'bg-[#8a6b56] text-white'
                        : 'border border-[#c9bfb4] bg-[#fdfcfa]'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                  </span>
                  <div className="flex-1 min-w-0 text-[14.5px] leading-relaxed">
                    <span className={checked ? 'text-[#8a7e72]' : 'text-[#1f1f1f] font-medium'}>
                      <TermText text={step.title} terms={terms} />：
                    </span>
                    <span className={checked ? 'text-[#a1958a]' : 'text-[#3c3632]'}>
                      <TermText text={step.subtitle} terms={terms} />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* 卡片 2：独立解谜（客观题本地即时校验 + 三阶温和向导） */}
        <section ref={puzzleSectionRef} className="paper-lg p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[#1f1f1f]">
              <Compass className="w-4 h-4 text-[#d97757]" />
              <span>场景判断与解谜</span>
            </div>
            <span className="pill text-[11.5px]">
              已解 {progress.solvedPuzzles.length}/{quest.puzzles.length}
            </span>
          </div>

          {quest.puzzles.map((p, idx) => {
            const isSolved = progress.solvedPuzzles.includes(p.id)
            const hintStage = progress.hintsUsed[p.id] ?? 0
            const fb = feedback[p.id]

            return (
              <div key={p.id} className="space-y-3 pt-1 first:pt-0">
                {idx > 0 && <div className="h-px bg-[#eee8e0] mb-3" />}

                <div className="rounded-2xl bg-[#f3efea] px-3.5 py-3 text-[13.5px] leading-relaxed text-[#5e544b]">
                  <span className="font-medium text-[#1f1f1f]">场景 {idx + 1}：</span>
                  <TermText text={p.scenario} terms={terms} />
                </div>

                <div className="text-[15px] font-medium text-[#1f1f1f] leading-relaxed">
                  <TermText text={p.question} terms={terms} />
                </div>

                <div className="space-y-2">
                  {p.options.map((opt, optIdx) => {
                    const chosen = selectedOptions[p.id] === optIdx
                    const isRight = isSolved && optIdx === p.correctIndex
                    const isSoftRetry = !isSolved && chosen && fb && !fb.ok
                    return (
                      <button
                        key={optIdx}
                        type="button"
                        disabled={isSolved}
                        onClick={() => handleCheckAnswer(p.id, optIdx, p.correctIndex, p.explanation)}
                        className={`w-full text-left rounded-2xl px-3.5 py-3 text-[14px] leading-relaxed transition-colors border ${
                          isRight
                            ? 'bg-[#eef6f0] border-[#bfd9c6] text-[#264b36] font-medium'
                            : isSoftRetry
                              ? 'bg-[#fbeae3] border-[#e8bfb0] text-[#8a472e]'
                              : 'bg-[#fdfcfa] border-[#ebe4dc] text-[#2b2724] active:bg-[#f3efea]'
                        }`}
                      >
                        <span className="text-[#8a7e72] font-medium mr-2">
                          {String.fromCharCode(65 + optIdx)}.
                        </span>
                        <TermText text={opt} terms={terms} />
                      </button>
                    )
                  })}
                </div>

                {/* 本地即时解析反馈（温和不刺眼） */}
                {(fb || isSolved) && (
                  <div
                    className={`rounded-2xl px-3.5 py-3 text-[13px] leading-relaxed ${
                      isSolved || fb?.ok
                        ? 'bg-[#eef6f0] text-[#2f5b42]'
                        : 'bg-[#f3efea] text-[#6f645a]'
                    }`}
                  >
                    {isSolved ? `✓ 解析：${p.explanation}` : fb?.msg}
                  </div>
                )}

                {/* 三阶温和向导提示 */}
                {!isSolved && (
                  <div className="space-y-2">
                    {hintStage > 0 &&
                      p.hints.slice(0, hintStage).map((h, hIdx) => (
                        <div
                          key={hIdx}
                          className="rounded-xl bg-[#faf5ee] border border-[#ece2d4] px-3 py-2.5 text-[12.5px] text-[#6f645a] leading-relaxed"
                        >
                          {h}
                        </div>
                      ))}
                    {hintStage < 3 && (
                      <button
                        type="button"
                        onClick={() => handleAskHint(p.id)}
                        className="inline-flex items-center gap-1.5 text-[12.5px] text-[#8a7e72] py-1 px-2 -ml-2 rounded-full active:bg-[#f3efea]"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                        {hintStage === 0 ? '有点拿不准？看第 1 条温和线索' : `再看一条线索（${hintStage + 1}/3）`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </section>

        {/* 卡片 3：费曼复述 + 体感难度（保留核心双核同步字段） */}
        <section ref={feynmanSectionRef} className="paper-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[#1f1f1f]">
              <MessageSquareText className="w-4 h-4 text-[#d97757]" />
              <span>1 分钟费曼大白话复述</span>
            </div>
            <span className="text-[11.5px] text-[#8a7e72]">草稿实时自动保存</span>
          </div>

          <p className="text-[14.5px] text-[#2b2724] leading-relaxed">
            <TermText text={quest.feynmanPrompt} terms={terms} />
          </p>

          <textarea
            rows={4}
            value={feynmanDraft}
            onChange={(e) => setFeynmanDraft(e.target.value)}
            placeholder="用你自己的大白话写 2～3 句（直接点 iPhone 键盘右下角麦克风口述最快）…"
            className="field"
          />

          <div className="rounded-2xl bg-[#f3efea] px-3.5 py-3 space-y-1.5">
            <div className="text-[12px] text-[#8a7e72]">自查小清单（提到这些就算抓准核心）：</div>
            {quest.feynmanChecklist.map((item) => (
              <div key={item} className="text-[13px] text-[#4f463f] leading-relaxed">
                · <TermText text={item} terms={terms} />
              </div>
            ))}
          </div>

          {/* 体感难度三选一 */}
          <div className="space-y-2 pt-1">
            <div className="text-[12.5px] text-[#8a7e72]">本关体感难度（用于晚间复盘动态校准）：</div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'easy', label: '轻松拿捏' },
                { id: 'just_right', label: '刚好有收获' },
                { id: 'hard', label: '有点吃力' },
              ].map((d) => {
                const active = (progress.difficulty ?? 'just_right') === d.id
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      syncProgress({ difficulty: d.id as 'easy' | 'just_right' | 'hard' })
                    }
                    className={`py-2.5 rounded-full text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-[#fbeae3] text-[#b9613f]'
                        : 'bg-[#f3efea] text-[#6f645a]'
                    }`}
                  >
                    {d.label}
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      </div>

      {/* 底部悬浮毛玻璃操作栏（避开 iPhone Home Indicator） */}
      <div
        className="fixed inset-x-0 z-40 mx-auto max-w-[440px] px-5"
        style={{ bottom: 'max(12px, var(--safe-bottom))' }}
      >
        <div className="glass rounded-full p-2 flex items-center gap-2">
          <button
            type="button"
            onClick={handleClickPrimarySubmit}
            className="flex-1 py-3 px-4 btn-primary text-[14.5px] flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            {alreadyCompleted ? '更新点评与微复盘' : '完成此关（查看点评）'}
          </button>
          <button
            type="button"
            onClick={onOpenStuck}
            className="px-4 py-3 rounded-full border border-[#d6cbc0] bg-white/60 text-[13.5px] text-[#6f645a] shrink-0 active:bg-[#f3efea]"
          >
            卡住了
          </button>
        </div>
      </div>

      {/* 「微复盘」毛玻璃底部抽屉（上方内嵌「AI 即时点评卡」） */}
      <Sheet
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        dim={0.16}
        zIndex={72}
        label="AI即时点评与微复盘"
      >
        <div className="px-5 pt-1 pb-6 overflow-y-auto space-y-4 no-scrollbar">
          {/* AI 即时点评卡 */}
          <div className="paper p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1f1f1f]">
                <Sparkles className="w-4 h-4 text-[#d97757]" />
                <span>AI 即时点评卡</span>
              </div>

              {grading ? (
                <span className="pill text-[11.5px]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  正在初评…
                </span>
              ) : aiGrade ? (
                <div className="flex items-center gap-2">
                  <span className="font-serif-cn text-[18px] font-bold text-[#1f1f1f]">
                    {aiGrade.score}
                    <span className="text-[12px] font-normal text-[#8a7e72]">/100</span>
                  </span>
                  <span
                    className={`pill text-[11.5px] font-medium ${
                      aiGrade.tier === '透彻' || aiGrade.tier === '抓准核心' ? 'pill-accent' : ''
                    }`}
                  >
                    {aiGrade.tier}
                  </span>
                </div>
              ) : null}
            </div>

            {grading && (
              <p className="text-[13.5px] text-[#8a7e72] py-2 leading-relaxed">
                正在对照本关 FDE 实操要点细读你的费曼复述，稍等几秒…
              </p>
            )}

            {!grading && aiGrade && (
              <div className="space-y-2.5 text-[13.5px] leading-relaxed">
                <div className="rounded-xl bg-[#faf7f2] px-3 py-2.5 text-[#2b2724]">
                  <span className="font-semibold text-[#1f1f1f]">亮点：</span>
                  {aiGrade.highlight}
                </div>
                <div className="rounded-xl bg-[#f3efea] px-3 py-2.5 text-[#4f463f]">
                  <span className="font-semibold text-[#1f1f1f]">可补全盲区：</span>
                  {aiGrade.gap}
                </div>
              </div>
            )}

            {!grading && !aiGrade && gradeNotice && (
              <div className="rounded-xl bg-[#f3efea] px-3.5 py-3 text-[12.5px] text-[#6f645a] leading-relaxed flex items-start justify-between gap-2">
                <span>{gradeNotice}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!getPasscode() ? (
                    <button
                      type="button"
                      onClick={onOpenPasscode}
                      className="pill pill-accent py-1 px-2.5 text-[12px]"
                    >
                      <KeyRound className="w-3 h-3" />
                      设口令
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void triggerAiGrade()}
                      className="pill py-1 px-2.5 text-[12px]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      重试
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="pt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-[#8a7e72]">
              <span>已同步记录 · 待晚间复盘最终校准六维雷达分</span>
              {aiGrade && (
                <button
                  type="button"
                  onClick={() => {
                    openAsk({
                      quote: `我的费曼复述：「${feynmanDraft.trim()}」｜初评盲区：「${aiGrade.gap}」`,
                      question: '针对刚才点评指出的盲区，帮我用具体例子补全一下？',
                      level: { id: quest.id, title: quest.title },
                    })
                  }}
                  className="text-[#b9613f] font-medium shrink-0 active:opacity-70"
                >
                  追问这个点评 →
                </button>
              )}
            </div>
          </div>

          {/* 微复盘体感标签 + 一句话收获 */}
          <div className="space-y-3">
            <div className="text-[13.5px] font-semibold text-[#1f1f1f]">微复盘 · 留下一句体感印记</div>
            <div className="flex flex-wrap gap-2">
              {MICRO_TAGS.map((tag) => {
                const active = microTag === tag
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setMicroTag(tag)}
                    className={`rounded-full px-3.5 py-1.5 text-[13px] transition-colors ${
                      active ? 'bg-[#d97757] text-white font-medium' : 'bg-[#f3efea] text-[#6f645a]'
                    }`}
                  >
                    {tag}
                  </button>
                )
              })}
            </div>

            <input
              value={microInsight}
              onChange={(e) => setMicroInsight(e.target.value)}
              placeholder="一句话记下今天最大的启发（选填）…"
              className="field text-[16px]"
            />
          </div>

          <button
            type="button"
            onClick={handleConfirmComplete}
            className="w-full py-3.5 btn-primary text-[15px]"
          >
            确认完成并同步至云端
          </button>
        </div>
      </Sheet>
    </div>
  )
}
