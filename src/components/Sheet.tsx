import { useEffect, type ReactNode } from 'react'

interface SheetProps {
  open: boolean
  onClose: () => void
  children: ReactNode
  height?: string
  /** 遮罩透明度：提问抽屉要让上半屏保持可见，用极淡遮罩 */
  dim?: number
  zIndex?: number
  label?: string
}

/** 底部毛玻璃半屏抽屉：缓慢上滑，点遮罩或顶部横条关闭 */
export function Sheet({ open, onClose, children, height = 'auto', dim = 0.12, zIndex = 60, label }: SheetProps) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="fixed inset-0" style={{ zIndex }} role="dialog" aria-label={label}>
      <div
        className="absolute inset-0 anim-fade-in"
        style={{ background: `rgba(31,31,31,${dim})` }}
        onClick={onClose}
      />
      <div
        className="absolute inset-x-0 bottom-0 mx-auto max-w-[520px] glass anim-sheet-up flex flex-col"
        style={{
          height,
          maxHeight: '92dvh',
          borderRadius: '24px 24px 0 0',
          paddingBottom: 'var(--safe-bottom)',
        }}
      >
        <button
          onClick={onClose}
          aria-label="收起"
          className="w-full pt-2.5 pb-1.5 flex justify-center shrink-0"
        >
          <span className="block w-10 h-1.5 rounded-full bg-[#d8cfc6]" />
        </button>
        {children}
      </div>
    </div>
  )
}
