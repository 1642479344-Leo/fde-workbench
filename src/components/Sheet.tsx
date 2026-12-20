import { useEffect, useRef, useState, type ReactNode } from 'react'

interface SheetProps {
  open: boolean
  onClose: () => void
  children: ReactNode
  /** 可选顶部标题/引用栏：与顶部横条合并为 >=44px 的统一拖拽下滑热区 */
  header?: ReactNode
  height?: string
  /** 遮罩透明度：提问抽屉要让上半屏保持可见，用极淡遮罩 */
  dim?: number
  zIndex?: number
  label?: string
}

const SHEET_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const CLOSE_DISTANCE_PX = 88
const FLICK_MIN_DISTANCE_PX = 28
const FLICK_VELOCITY_PX_PER_MS = 0.52
const TRANSITION_MS = 360

// 引用计数式 iOS 页面滚动强锁定：支持多个抽屉切换不丢原始滚动位置
let activeLockCount = 0
let lockedScrollY = 0

function acquireBodyScrollLock(): () => void {
  if (typeof window === 'undefined') return () => {}
  if (activeLockCount === 0) {
    lockedScrollY = window.scrollY || window.pageYOffset || 0
    const { style } = document.body
    style.position = 'fixed'
    style.top = `-${lockedScrollY}px`
    style.left = '0'
    style.right = '0'
    style.width = '100%'
    style.overflow = 'hidden'
  }
  activeLockCount += 1

  let released = false
  return () => {
    if (released) return
    released = true
    activeLockCount = Math.max(0, activeLockCount - 1)
    if (activeLockCount === 0) {
      const restoreY = lockedScrollY
      const { style } = document.body
      style.position = ''
      style.top = ''
      style.left = ''
      style.right = ''
      style.width = ''
      style.overflow = ''
      window.scrollTo({ top: restoreY, behavior: 'instant' as ScrollBehavior })
    }
  }
}

function findVerticalScrollContainer(
  target: EventTarget | null,
  boundary: HTMLElement | null,
): HTMLElement | null {
  let el =
    target instanceof HTMLElement
      ? target
      : target instanceof Node
        ? target.parentElement
        : null
  while (el && el !== boundary && el !== document.body) {
    if (el.hasAttribute('data-sheet-scroll') || el.tagName === 'TEXTAREA') {
      return el
    }
    const { overflowY } = window.getComputedStyle(el)
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return el
    }
    el = el.parentElement
  }
  return null
}

/** 底部毛玻璃半屏抽屉：支持顶部横条+标题区跟手下拉关闭、慢节奏无弹跳过渡、iOS 零滚动穿透 */
export function Sheet({
  open,
  onClose,
  children,
  header,
  height = 'auto',
  dim = 0.12,
  zIndex = 60,
  label,
}: SheetProps) {
  const [visible, setVisible] = useState(open)
  const [active, setActive] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [deltaY, setDeltaY] = useState(0)
  const [prevOpen, setPrevOpen] = useState(open)

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setVisible(true)
      setDragging(false)
      setDeltaY(0)
    } else {
      setActive(false)
      setDragging(false)
    }
  }

  const rootRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  const openRef = useRef(open)

  // 区分“轻点横条收起”与“拖拽松手回弹”，避免拖拽未过阈值松手时误触发 click 关闭
  const didDragRef = useRef(false)

  useEffect(() => {
    onCloseRef.current = onClose
    openRef.current = open
  })

  const isRendered = open || visible

  // 进出场动画控制（统一用 inline transform: translateY，不与拖拽争夺 CSS 层级）
  useEffect(() => {
    if (open) {
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setActive(true)
        })
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        window.cancelAnimationFrame(raf2)
      }
    }

    if (!visible) return

    // 收起前若焦点还在抽屉内输入框，先温和收起键盘避免 iOS 光标残影
    const focused = document.activeElement
    if (focused instanceof HTMLElement && panelRef.current?.contains(focused)) {
      focused.blur()
    }
    const timer = window.setTimeout(() => {
      setVisible(false)
      setDeltaY(0)
    }, TRANSITION_MS)
    return () => window.clearTimeout(timer)
  }, [open, visible])

  // iOS 底层页面强锁定：抽屉存在期间全程锁死背景，彻底隐藏后无感还原原滚动位置
  useEffect(() => {
    if (!isRendered) return
    return acquireBodyScrollLock()
  }, [isRendered])

  // Esc 快捷键收起
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // 顶部热区拖拽关闭（Touch + 桌面端 Mouse）
  useEffect(() => {
    if (!isRendered) return
    const handleEl = handleRef.current
    if (!handleEl) return

    let tracking = false
    let startY = 0
    let currentDelta = 0
    let anchorY = 0
    let anchorTime = 0
    let lastY = 0
    let lastTime = 0

    const shouldIgnoreStart = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      return Boolean(target.closest('[data-no-drag], input, textarea, select, a'))
    }

    const beginDrag = (clientY: number) => {
      const now = performance.now()
      tracking = true
      didDragRef.current = false
      startY = clientY
      currentDelta = 0
      anchorY = clientY
      anchorTime = now
      lastY = clientY
      lastTime = now
    }

    const moveDrag = (clientY: number) => {
      if (!tracking) return
      const now = performance.now()
      if (now - anchorTime > 80) {
        anchorY = lastY
        anchorTime = lastTime
      }
      lastY = clientY
      lastTime = now

      const raw = clientY - startY
      if (Math.abs(raw) > 6 && !didDragRef.current) {
        didDragRef.current = true
        setDragging(true)
      }
      // 只允许向下拖，禁止向上拖出顶部边界
      const clamped = raw > 0 ? raw : 0
      currentDelta = clamped
      if (didDragRef.current) {
        setDeltaY(clamped)
      }
    }

    const endDrag = () => {
      if (!tracking) return
      tracking = false
      if (!didDragRef.current) {
        setDragging(false)
        setDeltaY(0)
        return
      }

      const dt = Math.max(1, performance.now() - anchorTime)
      const velocityY = (lastY - anchorY) / dt
      const pullingBackUp = velocityY < -0.25
      const shouldClose =
        !pullingBackUp &&
        (currentDelta >= CLOSE_DISTANCE_PX ||
          (currentDelta >= FLICK_MIN_DISTANCE_PX && velocityY >= FLICK_VELOCITY_PX_PER_MS))

      setDragging(false)
      if (shouldClose && openRef.current) {
        onCloseRef.current()
      } else {
        setDeltaY(0)
      }

      // 延迟重置标记，拦截松手瞬间可能派生的合成 click
      window.setTimeout(() => {
        didDragRef.current = false
      }, 60)
    }

    const onTouchStart = (e: TouchEvent) => {
      if (!openRef.current || e.touches.length !== 1) return
      if (shouldIgnoreStart(e.target)) return
      beginDrag(e.touches[0].clientY)
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return
      e.preventDefault()
      moveDrag(e.touches[0].clientY)
    }

    const onTouchEnd = () => {
      endDrag()
    }

    const onMouseDown = (e: MouseEvent) => {
      if (!openRef.current || e.button !== 0) return
      if (shouldIgnoreStart(e.target)) return
      beginDrag(e.clientY)
      const onWinMove = (ev: MouseEvent) => moveDrag(ev.clientY)
      const onWinUp = () => {
        window.removeEventListener('mousemove', onWinMove)
        window.removeEventListener('mouseup', onWinUp)
        endDrag()
      }
      window.addEventListener('mousemove', onWinMove)
      window.addEventListener('mouseup', onWinUp)
    }

    handleEl.addEventListener('touchstart', onTouchStart, { passive: true })
    handleEl.addEventListener('touchmove', onTouchMove, { passive: false })
    handleEl.addEventListener('touchend', onTouchEnd)
    handleEl.addEventListener('touchcancel', onTouchEnd)
    handleEl.addEventListener('mousedown', onMouseDown)

    return () => {
      handleEl.removeEventListener('touchstart', onTouchStart)
      handleEl.removeEventListener('touchmove', onTouchMove)
      handleEl.removeEventListener('touchend', onTouchEnd)
      handleEl.removeEventListener('touchcancel', onTouchEnd)
      handleEl.removeEventListener('mousedown', onMouseDown)
    }
  }, [isRendered])

  // 全局手势隔离：拦截遮罩/底栏滑动，并在滚动容器到顶/到底/不足一屏时阻断 iOS 滚动链穿透
  useEffect(() => {
    if (!isRendered) return
    const rootEl = rootRef.current
    if (!rootEl) return

    let lastTouchX = 0
    let lastTouchY = 0

    const onRootTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      lastTouchX = e.touches[0].clientX
      lastTouchY = e.touches[0].clientY
    }

    const onRootTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      const x = e.touches[0].clientX
      const y = e.touches[0].clientY
      const stepDx = x - lastTouchX
      const stepDy = y - lastTouchY
      lastTouchX = x
      lastTouchY = y

      const target = e.target
      // 顶部拖拽热区已由专属监听器接管
      if (target instanceof Node && handleRef.current?.contains(target)) {
        e.preventDefault()
        return
      }

      // 遮罩层或抽屉面板外：一律禁止触发页面滚动
      const panelEl = panelRef.current
      if (!panelEl || !(target instanceof Node) || !panelEl.contains(target)) {
        e.preventDefault()
        return
      }

      // 输入框内纯横向移动光标放行，纵向滑动拦截
      if (target instanceof HTMLInputElement && Math.abs(stepDx) > Math.abs(stepDy)) {
        return
      }

      const scrollEl = findVerticalScrollContainer(target, panelEl)
      if (!scrollEl) {
        // 非滚动区（如底部输入框、快捷追问胶囊、留白区）：严禁拖动底层页面
        e.preventDefault()
        return
      }

      const canScroll = scrollEl.scrollHeight > scrollEl.clientHeight + 1
      if (!canScroll) {
        // 聊天记录不足一屏时严禁把滑动传递给外层页面
        e.preventDefault()
        return
      }

      const atTop = scrollEl.scrollTop <= 0
      const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1
      if ((atTop && stepDy > 0) || (atBottom && stepDy < 0)) {
        // 已滑到顶继续下拉、或已滑到底继续上拉时阻断 iOS 橡皮筋穿透
        e.preventDefault()
      }
    }

    rootEl.addEventListener('touchstart', onRootTouchStart, { passive: true })
    rootEl.addEventListener('touchmove', onRootTouchMove, { passive: false })
    return () => {
      rootEl.removeEventListener('touchstart', onRootTouchStart)
      rootEl.removeEventListener('touchmove', onRootTouchMove)
    }
  }, [isRendered])

  if (!isRendered) return null

  const dragProgress = Math.min(1, deltaY / 320)
  const backdropOpacity = active ? Math.max(0.15, 1 - dragProgress * 0.85) : 0
  const sheetTransform = active ? `translateY(${deltaY}px)` : 'translateY(105%)'

  return (
    <div ref={rootRef} className="fixed inset-0" style={{ zIndex }} role="dialog" aria-label={label}>
      {/* 半透明遮罩层：手势完全隔离，随拖拽进度轻微变淡 */}
      <div
        className="absolute inset-0"
        style={{
          background: `rgba(31, 31, 31, ${dim})`,
          opacity: backdropOpacity,
          touchAction: 'none',
          transition: dragging ? 'none' : `opacity 0.36s ${SHEET_EASE}`,
        }}
        onClick={onClose}
      />

      {/* 抽屉主体：落日琥珀慢动效，无弹跳、无缩放 */}
      <div
        ref={panelRef}
        className="absolute inset-x-0 bottom-0 mx-auto max-w-[520px] glass flex flex-col overflow-hidden"
        style={{
          height,
          maxHeight: '92dvh',
          borderRadius: '24px 24px 0 0',
          paddingBottom: 'var(--safe-bottom)',
          transform: sheetTransform,
          transition: dragging ? 'none' : `transform 0.36s ${SHEET_EASE}`,
          willChange: 'transform',
        }}
      >
        {/* 顶部拖拽下滑热区（横条 + 可选标题/引用栏，总高度 >= 46px） */}
        <div
          ref={handleRef}
          data-sheet-drag-handle
          className="w-full shrink-0 select-none cursor-grab active:cursor-grabbing flex flex-col justify-center"
          style={{ touchAction: 'none', minHeight: '46px' }}
        >
          <div className="w-full pt-3 pb-2 flex justify-center">
            <button
              type="button"
              onClick={() => {
                if (didDragRef.current) return
                onClose()
              }}
              aria-label="收起"
              className="px-6 py-1 -my-1 flex justify-center"
            >
              <span className="block w-10 h-1.5 rounded-full bg-[#d8cfc6]" />
            </button>
          </div>
          {header}
        </div>

        {children}
      </div>
    </div>
  )
}
