import { Sheet } from './Sheet'
import { usePersistentState, removeLocal } from '../lib/persist'
import type { Quest } from '../types'

interface StuckSheetProps {
  quest: Quest | null
  existingNote?: string
  onClose: () => void
  onSaveStuck: (quest: Quest, note: string) => void
  onClearStuck?: (quest: Quest) => void
}

const STUCK_PRESETS = ['概念还没吃透', '不确定业务边界怎么划', '实操步骤不知道怎么下手', '想留到晚间复盘一起聊']

export function StuckSheet({
  quest,
  existingNote,
  onClose,
  onSaveStuck,
  onClearStuck,
}: StuckSheetProps) {
  const draftKey = quest ? `draft_stuck_${quest.id}` : 'draft_stuck_none'
  const [note, setNote] = usePersistentState<string>(draftKey, existingNote ?? '')

  if (!quest) return null

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cleaned = note.trim() || '先记个卡点，留待复盘拆解'
    onSaveStuck(quest, cleaned)
    removeLocal(draftKey)
    onClose()
  }

  return (
    <Sheet open={Boolean(quest)} onClose={onClose} dim={0.14} zIndex={75} label="记录卡点">
      <form onSubmit={handleSubmit} className="px-5 pt-1 pb-6 space-y-4">
        <div className="space-y-1">
          <div className="text-[12px] text-[#8a7e72]">无负罪感卡点记录 · {quest.title}</div>
          <h3 className="font-serif-cn text-[18px] font-bold text-[#1f1f1f]">卡在哪一步了？先记下来就好</h3>
          <p className="text-[13px] text-[#8a7e72] leading-relaxed">
            真实的 FDE 落地本来就会遇到卡点，记下来后会自动同步给晚间复盘帮你一起拆解。
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {STUCK_PRESETS.map((preset) => (
            <button
              type="button"
              key={preset}
              onClick={() => setNote((prev) => (prev ? `${prev}；${preset}` : preset))}
              className="pill py-1.5 px-3 text-[12.5px] active:bg-[#e8e1d9]"
            >
              + {preset}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="随手写一句卡住的地方（可用输入法语音直接说）…"
          className="field text-[15px]"
        />

        <div className="flex items-center gap-2.5 pt-1">
          <button type="submit" className="flex-1 py-3 btn-primary text-[15px]">
            标记卡点并留待复盘
          </button>
          {existingNote && onClearStuck && (
            <button
              type="button"
              onClick={() => {
                onClearStuck(quest)
                removeLocal(draftKey)
                onClose()
              }}
              className="px-4 py-3 rounded-full bg-[#f3efea] text-[13.5px] text-[#6f645a]"
            >
              已解开
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}
