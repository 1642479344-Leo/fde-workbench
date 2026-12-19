import { useRef, useState } from 'react'
import { Download, FileText, KeyRound, RefreshCw, ShieldCheck, Upload } from 'lucide-react'
import { Sheet } from './Sheet'
import { clearPasscode } from '../lib/ai'
import { DIMENSION_META, localDateKey, type Quest, type WorkbenchState } from '../types'

interface SettingsSheetProps {
  open: boolean
  onClose: () => void
  state: WorkbenchState
  allQuests: Quest[]
  hasPasscode: boolean
  onOpenPasscode: () => void
  onPasscodeCleared: () => void
  onSwitchSyncCode: (nextCode: string) => void
  onImportState: (restored: WorkbenchState) => void
  onToast: (msg: string) => void
}

export function SettingsSheet({
  open,
  onClose,
  state,
  allQuests,
  hasPasscode,
  onOpenPasscode,
  onPasscodeCleared,
  onSwitchSyncCode,
  onImportState,
  onToast,
}: SettingsSheetProps) {
  const [syncInput, setSyncInput] = useState(state.sync_code)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const handleExportMarkdown = () => {
    const today = localDateKey()
    const radarLines = DIMENSION_META.map(
      (d) => `- **${d.label}**：${state.radar_scores[d.key] ?? 0} / 100（${d.plainDesc}）`,
    ).join('\n')

    const feynmanLines = allQuests
      .filter((q) => state.quest_progress[q.id]?.feynmanNote)
      .map((q) => {
        const p = state.quest_progress[q.id]
        const gradeStr = p.aiGrade ? `\n- AI 初评：${p.aiGrade.score}/100（${p.aiGrade.tier}）｜盲区：${p.aiGrade.gap}` : ''
        return `### ${q.title}\n- 状态：${state.completed_quests.includes(q.id) ? '已完成' : '进行中'}\n- 体感难度：${p.difficulty ?? '未标'}${gradeStr}\n- 费曼复述：${p.feynmanNote}\n`
      })
      .join('\n')

    const md = `---
tags: [FDE, 学习档案, 工作台导出]
updated_at: "${today}"
sync_code: "${state.sync_code}"
---

# FDE 学习档案与复盘沉淀（${today}）

- **连续打卡**：${state.streak_days} 天
- **已完成关卡**：${state.completed_quests.length} / ${allQuests.length}

## 一、六维能力雷达分
${radarLines}

## 二、费曼复述与初评记录
${feynmanLines || '- 暂无费曼复述记录'}
`
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `FDE学习档案_${today}.md`
    a.click()
    URL.revokeObjectURL(url)
    onToast('已导出 Obsidian Markdown 学习笔记')
  }

  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fde-workbench-${state.sync_code}-${localDateKey()}.json`
    a.click()
    URL.revokeObjectURL(url)
    onToast('已导出 JSON 完整备份')
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result))
        if (parsed && typeof parsed === 'object' && 'radar_scores' in parsed) {
          onImportState({
            ...(parsed as WorkbenchState),
            sync_code: state.sync_code,
            updated_at: new Date().toISOString(),
          })
          onToast('存档备份已恢复并同步云端')
        } else {
          onToast('文件格式不匹配，请选择工作台导出的备份 JSON')
        }
      } catch {
        onToast('读取备份文件失败')
      } finally {
        e.target.value = ''
      }
    }
    reader.readAsText(file)
  }

  return (
    <Sheet open={open} onClose={onClose} dim={0.16} zIndex={78} label="工作台设置">
      <div className="px-5 pt-1 pb-7 space-y-5 overflow-y-auto no-scrollbar">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-serif-cn text-[19px] font-bold text-[#1f1f1f]">设置与安全锁</h3>
            <p className="text-[12.5px] text-[#8a7e72]">管理 AI 防盗刷口令、跨端同步与本地备份</p>
          </div>
          <span className="pill text-[11.5px]">v2.0 落日琥珀</span>
        </div>

        {/* 1. 防盗刷访问口令 */}
        <div className="paper p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#1f1f1f]">
              <KeyRound className="w-4 h-4 text-[#d97757]" />
              <span>AI 防盗刷访问口令</span>
            </div>
            <span className={hasPasscode ? 'pill pill-accent' : 'pill'}>
              {hasPasscode ? '本机已开启免密' : '未设置'}
            </span>
          </div>
          <p className="text-[12.5px] text-[#8a7e72] leading-relaxed">
            每次调用划词提问或作业初评时自动携带，云端校验通过才调用 Gemini。
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenPasscode()
              }}
              className="flex-1 py-2.5 rounded-full bg-[#f3efea] text-[13.5px] font-medium text-[#1f1f1f] inline-flex items-center justify-center gap-1.5"
            >
              <ShieldCheck className="w-4 h-4 text-[#d97757]" />
              {hasPasscode ? '修改 / 重新验证口令' : '输入访问口令'}
            </button>
            {hasPasscode && (
              <button
                type="button"
                onClick={() => {
                  clearPasscode()
                  onPasscodeCleared()
                  onToast('已重置本机保存的访问口令')
                }}
                className="px-4 py-2.5 rounded-full bg-[#fbeae3] text-[13px] text-[#b9613f]"
              >
                重置
              </button>
            )}
          </div>
        </div>

        {/* 2. 跨设备数据同步口令 */}
        <div className="paper p-4 space-y-2.5">
          <div className="text-[14px] font-semibold text-[#1f1f1f]">Supabase 跨端数据口令</div>
          <p className="text-[12.5px] text-[#8a7e72]">
            与每日陪学复盘窗口保持同一口令（默认 `leo-fde-main`），学习进度自动双向同步。
          </p>
          <div className="flex items-center gap-2">
            <input
              value={syncInput}
              onChange={(e) => setSyncInput(e.target.value)}
              placeholder="如 leo-fde-main"
              className="field py-2 text-[16px]"
            />
            <button
              type="button"
              onClick={() => onSwitchSyncCode(syncInput)}
              className="shrink-0 px-4 py-2.5 btn-primary text-[13.5px] inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              切换
            </button>
          </div>
        </div>

        {/* 3. Obsidian 导出与存档备份 */}
        <div className="paper p-4 space-y-2.5">
          <div className="text-[14px] font-semibold text-[#1f1f1f]">数据导出与备份</div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="rounded-2xl bg-[#f3efea] px-3 py-2.5 text-[13px] text-[#1f1f1f] inline-flex items-center justify-center gap-1.5"
            >
              <FileText className="w-4 h-4 text-[#8a7e72]" />
              导出 Markdown
            </button>
            <button
              type="button"
              onClick={handleExportJSON}
              className="rounded-2xl bg-[#f3efea] px-3 py-2.5 text-[13px] text-[#1f1f1f] inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4 text-[#8a7e72]" />
              备份 JSON
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="w-full py-2 rounded-2xl border border-dashed border-[#d8cfc6] text-[12.5px] text-[#8a7e72] inline-flex items-center justify-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            从本地 JSON 恢复存档备份
          </button>
        </div>
      </div>
    </Sheet>
  )
}
