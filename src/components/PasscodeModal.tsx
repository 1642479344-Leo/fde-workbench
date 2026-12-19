import { useState } from 'react'
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react'
import { getPasscode, setPasscode, clearPasscode, verifyPasscode } from '../lib/ai'

interface PasscodeModalProps {
  open: boolean
  onClose: () => void
  onVerified: () => void
}

/**
 * 极简防盗刷安全锁弹窗（落日琥珀毛玻璃风格）
 * 验证通过后写入本机 localStorage，后续打开免密；
 * 若云端尚未配置 ACCESS_PASSCODE，也给出清晰指引并允许先关闭浏览本地关卡。
 */
export function PasscodeModal({ open, onClose, onVerified }: PasscodeModalProps) {
  const existing = getPasscode()
  const [input, setInput] = useState(existing)
  const [checking, setChecking] = useState(false)
  const [hint, setHint] = useState<{ type: 'error' | 'warn' | 'ok'; text: string } | null>(null)

  if (!open) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleaned = input.trim()
    if (!cleaned) {
      setHint({ type: 'error', text: '请先输入你的专属访问口令' })
      return
    }
    setChecking(true)
    setHint(null)
    const result = await verifyPasscode(cleaned)
    setChecking(false)

    if (result === 'ok') {
      setPasscode(cleaned)
      setHint({ type: 'ok', text: '口令验证通过，本设备已开启自动免密' })
      window.setTimeout(() => {
        onVerified()
      }, 350)
      return
    }

    if (result === 'wrong') {
      setHint({ type: 'error', text: '访问口令不匹配，请核对后再试' })
      return
    }

    if (result === 'not_configured') {
      // 方便尚未在 Supabase 填入 ACCESS_PASSCODE 时先保存在本地并正常浏览界面
      setPasscode(cleaned)
      setHint({
        type: 'warn',
        text: '口令已暂存本机；检测到 Supabase 后台还未填写 ACCESS_PASSCODE 密钥，填好后 AI 提问与点评即可生效。',
      })
      return
    }

    setHint({ type: 'warn', text: '网络暂时连不上云函数，你可先浏览关卡与本地做题' })
  }

  const handleClear = () => {
    clearPasscode()
    setInput('')
    setHint({ type: 'warn', text: '已清除本机保存的访问口令' })
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center px-6 anim-fade-in"
      style={{ background: 'rgba(31, 31, 31, 0.18)' }}
      role="dialog"
      aria-label="输入访问口令"
    >
      <div className="w-full max-w-[360px] glass rounded-[24px] p-6 space-y-4 anim-fade-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#fbeae3] text-[#d97757] flex items-center justify-center shrink-0">
              <KeyRound className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="font-serif-cn text-[18px] font-bold text-[#1f1f1f]">输入访问口令</h2>
              <p className="text-[12px] text-[#8a7e72]">保护你的专属 AI 陪学额度，验证一次本机免密</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="先浏览工作台"
            className="p-1.5 rounded-full text-[#8a7e72] active:bg-[#f3efea]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="输入你在 Supabase 设置的口令"
            autoComplete="current-password"
            className="field text-[15px]"
          />

          {hint && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed ${
                hint.type === 'ok'
                  ? 'bg-[#eef6f0] text-[#3b6e52]'
                  : hint.type === 'error'
                    ? 'bg-[#fbeae3] text-[#b9613f]'
                    : 'bg-[#f3efea] text-[#6f645a]'
              }`}
            >
              {hint.text}
            </div>
          )}

          <button
            type="submit"
            disabled={checking}
            className="w-full py-3 btn-primary text-[15px] flex items-center justify-center gap-2"
          >
            {checking ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                正在验证…
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                解锁 AI 陪学与初评
              </>
            )}
          </button>
        </form>

        <div className="flex items-center justify-between pt-1 text-[12px] text-[#8a7e72]">
          <button onClick={onClose} className="py-1 active:opacity-70">
            暂不开启 AI，先看今日计划
          </button>
          {existing && (
            <button onClick={handleClear} className="py-1 text-[#b9613f] active:opacity-70">
              清除已存口令
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
