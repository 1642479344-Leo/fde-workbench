import { useState } from 'react'
import {
  X,
  ArrowRight,
  CheckCircle2,
  Compass,
  HelpCircle,
  Sparkles,
  BookOpen,
  MessageSquareText,
  Trophy,
} from 'lucide-react'
import { DIMENSION_META, type Quest, type QuestProgress } from '../types'

interface QuestModalProps {
  quest: Quest
  initialProgress?: QuestProgress
  alreadyCompleted: boolean
  onClose: () => void
  onSaveProgress: (progress: QuestProgress) => void
  onCompleteQuest: (progress: QuestProgress) => void
}

const EMPTY_PROGRESS: QuestProgress = {
  attempts: {},
  solvedPuzzles: [],
  hintsUsed: {},
  feynmanNote: '',
  difficulty: null,
}

export function QuestModal({
  quest,
  initialProgress,
  alreadyCompleted,
  onClose,
  onSaveProgress,
  onCompleteQuest,
}: QuestModalProps) {
  const [step, setStep] = useState<'learn' | 'puzzle' | 'feynman' | 'done'>('learn')
  const [progress, setProgress] = useState<QuestProgress>(initialProgress ?? EMPTY_PROGRESS)
  const [selectedOption, setSelectedOption] = useState<Record<string, number>>({})
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({})

  const allPuzzlesSolved = quest.puzzles.every((p) => progress.solvedPuzzles.includes(p.id))

  const updateProgress = (next: QuestProgress) => {
    setProgress(next)
    onSaveProgress(next)
  }

  const handleCheckAnswer = (puzzleId: string, optionIdx: number, correctIdx: number, explanation: string) => {
    setSelectedOption((prev) => ({ ...prev, [puzzleId]: optionIdx }))
    const prevAttempts = progress.attempts[puzzleId] ?? 0
    const nextAttempts = prevAttempts + 1

    if (optionIdx === correctIdx) {
      const solved = progress.solvedPuzzles.includes(puzzleId)
        ? progress.solvedPuzzles
        : [...progress.solvedPuzzles, puzzleId]
      updateProgress({
        ...progress,
        attempts: { ...progress.attempts, [puzzleId]: nextAttempts },
        solvedPuzzles: solved,
      })
      setFeedback((prev) => ({
        ...prev,
        [puzzleId]: { ok: true, msg: `解谜成功！${explanation}` },
      }))
    } else {
      updateProgress({
        ...progress,
        attempts: { ...progress.attempts, [puzzleId]: nextAttempts },
      })
      setFeedback((prev) => ({
        ...prev,
        [puzzleId]: {
          ok: false,
          msg:
            nextAttempts >= 2
              ? '这题稍微有点绕，再试一次看看；如果实在卡壳，可以点下方「求助向导」拿 1 条温和线索。'
              : '还没完全对上思路，不急，再回头想想刚才的可视化图解，自己试着再挑一次！',
        },
      }))
    }
  }

  const handleAskGuide = (puzzleId: string) => {
    const currentStage = progress.hintsUsed[puzzleId] ?? 0
    if (currentStage >= 3) return
    const nextStage = currentStage + 1
    updateProgress({
      ...progress,
      hintsUsed: { ...progress.hintsUsed, [puzzleId]: nextStage },
    })
  }

  const handleFinish = () => {
    const finalProgress: QuestProgress = {
      ...progress,
      difficulty: progress.difficulty ?? 'just_right',
      completedAt: new Date().toISOString(),
    }
    setProgress(finalProgress)
    onCompleteQuest(finalProgress)
    setStep('done')
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#221a14] border border-[#d9a048]/45 shadow-2xl">
        {/* 顶部栏 */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-[#221a14]/95 backdrop-blur border-b border-[#d9a048]/25">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-[#e8a849] font-medium">
              {quest.chapter} · 约 {quest.durationMinutes} 分钟
            </div>
            <h2 className="text-base font-bold text-[#f7efe4] truncate">{quest.title}</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="p-2 rounded-full bg-[#2f241d] text-[#b9a690] hover:text-[#f7efe4] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 步骤指示条 */}
        {step !== 'done' && (
          <div className="px-5 pt-3 pb-2 flex items-center gap-2 text-xs">
            {[
              { id: 'learn', label: '1. 看图学', icon: BookOpen },
              { id: 'puzzle', label: '2. 独立解谜', icon: Compass },
              { id: 'feynman', label: '3. 费曼复述', icon: MessageSquareText },
            ].map((item) => {
              const Icon = item.icon
              const active = step === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setStep(item.id as 'learn' | 'puzzle' | 'feynman')}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border transition ${
                    active
                      ? 'bg-[#e8a849]/20 border-[#f0b354] text-[#f5c36c] font-semibold'
                      : 'bg-[#2a2019] border-[#d9a048]/20 text-[#b9a690]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>
        )}

        <div className="p-5 space-y-5">
          {/* STEP 1: 可视化知识卡 */}
          {step === 'learn' && (
            <>
              <div className="space-y-3">
                <div className="text-xs font-medium text-[#e8a849]">可视化核心流程图</div>
                <div className="space-y-2">
                  {quest.visualFlow.map((node, idx) => (
                    <div key={node.title} className="relative">
                      <div className="rounded-2xl p-3.5 bg-[#2e231c] border border-[#d9a048]/30 flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="text-sm font-semibold text-[#f7efe4]">{node.title}</div>
                          <div className="text-xs text-[#cbb8a1] leading-relaxed">{node.subtitle}</div>
                        </div>
                        <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-[#e8a849]/15 text-[#f5c36c] border border-[#e8a849]/30">
                          {node.tag}
                        </span>
                      </div>
                      {idx < quest.visualFlow.length - 1 && (
                        <div className="flex justify-center py-1 text-[#e8a849]/60 text-xs">↓</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-medium text-[#e8a849]">大白话核心要点（拒绝纯文字堆砌）</div>
                {quest.keyPoints.map((kp) => (
                  <div
                    key={kp.term}
                    className="rounded-xl p-3 bg-[#281f19] border border-[#d9a048]/20 text-xs leading-relaxed"
                  >
                    <span className="font-semibold text-[#f5c36c]">{kp.term}：</span>
                    <span className="text-[#e7dac9]">{kp.plain}</span>
                  </div>
                ))}
              </div>

              <button
                onClick={() => setStep('puzzle')}
                className="w-full py-3.5 rounded-2xl amber-btn font-bold text-sm flex items-center justify-center gap-2"
              >
                看懂了，开始独立解谜
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {/* STEP 2: 独立解谜 + 三阶温和向导 */}
          {step === 'puzzle' && (
            <>
              <div className="rounded-xl p-3 bg-[#2c221b] border border-[#d9a048]/25 text-xs text-[#cbb8a1] flex items-center gap-2">
                <Compass className="w-4 h-4 text-[#f0b354] shrink-0" />
                <span>
                  <strong className="text-[#f5c36c]">独立解谜模式已开启：</strong>
                  默认隐藏答案，先自己动手判断；实在卡壳时再点下方「求助向导」拿阶梯线索。
                </span>
              </div>

              {quest.puzzles.map((p, idx) => {
                const isSolved = progress.solvedPuzzles.includes(p.id)
                const attempts = progress.attempts[p.id] ?? 0
                const hintStage = progress.hintsUsed[p.id] ?? 0
                const fb = feedback[p.id]

                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl p-4 border space-y-3 ${
                      isSolved
                        ? 'bg-[#222923] border-[#6bc497]/45'
                        : 'bg-[#2b211a] border-[#d9a048]/30'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#f5c36c]">实战谜题 {idx + 1}</span>
                      {isSolved ? (
                        <span className="flex items-center gap-1 text-[#6bc497] font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> 已攻克
                        </span>
                      ) : (
                        <span className="text-[#b9a690]">已尝试 {attempts} 次</span>
                      )}
                    </div>

                    <div className="text-xs text-[#cbb8a1] bg-[#1f1813] p-3 rounded-xl border border-[#d9a048]/15 leading-relaxed">
                      场景：{p.scenario}
                    </div>

                    <div className="text-sm font-medium text-[#f7efe4] leading-snug">{p.question}</div>

                    <div className="space-y-2">
                      {p.options.map((opt, optIdx) => {
                        const chosen = selectedOption[p.id] === optIdx
                        const isRightChoice = isSolved && optIdx === p.correctIndex
                        return (
                          <button
                            key={optIdx}
                            disabled={isSolved}
                            onClick={() => handleCheckAnswer(p.id, optIdx, p.correctIndex, p.explanation)}
                            className={`w-full text-left p-3 rounded-xl border text-xs leading-relaxed transition ${
                              isRightChoice
                                ? 'bg-[#6bc497]/20 border-[#6bc497] text-[#eafff2] font-medium'
                                : chosen && fb && !fb.ok
                                  ? 'bg-[#e8835a]/15 border-[#e8835a]/70 text-[#ffded2]'
                                  : 'bg-[#231b15] border-[#d9a048]/20 text-[#e7dac9] hover:border-[#f0b354]/60'
                            }`}
                          >
                            <span className="font-mono text-[#e8a849] mr-2">
                              {String.fromCharCode(65 + optIdx)}.
                            </span>
                            {opt}
                          </button>
                        )
                      })}
                    </div>

                    {fb && (
                      <div
                        className={`rounded-xl p-3 text-xs leading-relaxed ${
                          fb.ok
                            ? 'bg-[#6bc497]/15 border border-[#6bc497]/40 text-[#d8f7e6]'
                            : 'bg-[#e8835a]/15 border border-[#e8835a]/35 text-[#ffd9cb]'
                        }`}
                      >
                        {fb.msg}
                      </div>
                    )}

                    {/* 三阶向导提示区 */}
                    {!isSolved && (
                      <div className="pt-1 space-y-2">
                        {hintStage > 0 && (
                          <div className="space-y-1.5">
                            {p.hints.slice(0, hintStage).map((h, hIdx) => (
                              <div
                                key={hIdx}
                                className="rounded-xl p-2.5 bg-[#e8a849]/10 border border-[#e8a849]/30 text-xs text-[#f5d59c] leading-relaxed"
                              >
                                {h}
                              </div>
                            ))}
                          </div>
                        )}
                        {hintStage < 3 && (
                          <button
                            onClick={() => handleAskGuide(p.id)}
                            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-[#231b15] border border-[#d9a048]/35 text-[#e8a849] hover:bg-[#e8a849]/15 transition"
                          >
                            <HelpCircle className="w-3.5 h-3.5" />
                            {hintStage === 0
                              ? '实在卡壳？求助向导（第 1 阶线索）'
                              : `再要一条线索（第 ${hintStage + 1}/3 阶）`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              <button
                onClick={() => setStep('feynman')}
                disabled={!allPuzzlesSolved}
                className={`w-full py-3.5 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition ${
                  allPuzzlesSolved
                    ? 'amber-btn'
                    : 'bg-[#332821] text-[#8d7b68] border border-[#d9a048]/15 cursor-not-allowed'
                }`}
              >
                {allPuzzlesSolved ? '谜题全破！进入 1 分钟费曼复述' : '先攻克上面的实战谜题即可继续'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {/* STEP 3: 费曼复述 + 体感难度反馈 */}
          {step === 'feynman' && (
            <>
              <div className="rounded-2xl p-4 bg-[#2b211a] border border-[#d9a048]/35 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#f5c36c]">
                  <MessageSquareText className="w-4 h-4" />
                  1 分钟费曼教学演练（讲给零基础小白听）
                </div>
                <p className="text-sm text-[#f7efe4] leading-relaxed">{quest.feynmanPrompt}</p>

                <textarea
                  rows={4}
                  value={progress.feynmanNote}
                  onChange={(e) => updateProgress({ ...progress, feynmanNote: e.target.value })}
                  placeholder="用你自己的大白话写下 2～3 句话（手机上也可以直接用语音输入法说出来）..."
                  className="w-full rounded-xl p-3 bg-[#1c1510] border border-[#d9a048]/30 text-sm text-[#f7efe4] placeholder:text-[#7c6a58] focus:outline-none focus:border-[#f0b354]"
                />

                <div className="space-y-1">
                  <div className="text-[11px] text-[#b9a690]">自查小清单（讲到这两点就算满分）：</div>
                  {quest.feynmanChecklist.map((c) => (
                    <div key={c} className="text-xs text-[#d6c3ad] flex items-center gap-1.5">
                      <span className="text-[#e8a849]">✦</span> {c}
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl p-4 bg-[#2b211a] border border-[#d9a048]/25 space-y-2.5">
                <div className="text-xs font-semibold text-[#f5c36c]">
                  今天这关的体感难度如何？（系统会自动同步，吃力时下次自动降难度）
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  {[
                    { id: 'easy', label: '轻松拿捏' },
                    { id: 'just_right', label: '刚好有收获' },
                    { id: 'hard', label: '有点吃力' },
                  ].map((d) => {
                    const active = (progress.difficulty ?? 'just_right') === d.id
                    return (
                      <button
                        key={d.id}
                        onClick={() =>
                          updateProgress({
                            ...progress,
                            difficulty: d.id as 'easy' | 'just_right' | 'hard',
                          })
                        }
                        className={`py-2.5 rounded-xl border transition ${
                          active
                            ? 'bg-[#e8a849]/25 border-[#f0b354] text-[#fff3dd] font-semibold'
                            : 'bg-[#211914] border-[#d9a048]/20 text-[#b9a690]'
                        }`}
                      >
                        {d.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <button
                onClick={handleFinish}
                disabled={progress.feynmanNote.trim().length < 6}
                className={`w-full py-3.5 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 transition ${
                  progress.feynmanNote.trim().length >= 6
                    ? 'amber-btn'
                    : 'bg-[#332821] text-[#8d7b68] border border-[#d9a048]/15 cursor-not-allowed'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                {alreadyCompleted ? '保存复盘并同步云端' : `提交通关 · 领取 +${quest.expReward} EXP`}
              </button>
            </>
          )}

          {/* STEP 4: 通关正反馈庆贺 */}
          {step === 'done' && (
            <div className="py-4 text-center space-y-5">
              <div className="w-16 h-16 mx-auto rounded-full bg-[#e8a849]/20 border border-[#f0b354] flex items-center justify-center shadow-[0_0_28px_rgba(232,168,73,0.35)]">
                <Trophy className="w-8 h-8 text-[#f5c36c]" />
              </div>

              <div className="space-y-1.5">
                <div className="text-xs uppercase tracking-widest text-[#e8a849]">关卡已通关 · 云端已同步</div>
                <h3 className="text-xl font-bold text-[#f7efe4]">{quest.title}</h3>
                <p className="text-xs text-[#cbb8a1]">
                  {progress.difficulty === 'hard'
                    ? '你已经非常棒地啃下了这关！系统已记下“有点吃力”，下关会自动帮你拆得更细。'
                    : '又拿下一块真实业务交付拼图，你的六维能力雷达图已经自动涨分！'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                <span className="px-3 py-1 rounded-full bg-[#e8a849]/20 border border-[#f0b354]/50 text-[#f5c36c] font-mono">
                  +{alreadyCompleted ? 0 : quest.expReward} EXP
                </span>
                {Object.entries(quest.dimensionDeltas).map(([k, v]) => {
                  const meta = DIMENSION_META.find((d) => d.key === k)
                  return (
                    <span
                      key={k}
                      className="px-3 py-1 rounded-full bg-[#6bc497]/15 border border-[#6bc497]/40 text-[#6bc497]"
                    >
                      {meta?.shortLabel} +{alreadyCompleted ? 0 : v}
                    </span>
                  )
                })}
              </div>

              {quest.unlocksCard && (
                <div className="text-left rounded-2xl p-4 bg-gradient-to-br from-[#3b2c1e] to-[#261c15] border border-[#f0b354]/60 space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#f5c36c]">
                    ✦ 解锁新作品集卡片 · {quest.unlocksCard.badge}
                  </div>
                  <div className="text-sm font-bold text-[#fff5e4]">{quest.unlocksCard.title}</div>
                  <div className="text-xs text-[#d6c3ad] leading-relaxed">{quest.unlocksCard.summary}</div>
                </div>
              )}

              <button onClick={onClose} className="w-full py-3.5 rounded-2xl amber-btn font-bold text-sm">
                返回工作台查看成长
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
