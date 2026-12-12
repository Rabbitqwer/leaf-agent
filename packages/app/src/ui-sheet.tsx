import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { CloseIcon } from './icons.js'

export function BottomSheet({ open, title, onClose, children }: {
  open: boolean
  title?: string
  onClose: () => void
  children: ReactNode
}) {
  const [mounted, setMounted] = useState(open)
  const closing = mounted && !open
  const sheet = useRef<HTMLElement | null>(null)
  const backdrop = useRef<HTMLButtonElement | null>(null)
  const drag = useRef<{ startY: number; startT: number; dy: number; height: number } | null>(null)
  const motion = useRef<Animation | null>(null)
  const settleTimer = useRef<number | undefined>(undefined)
  const snapshot = useRef({ title, children })
  if (open) snapshot.current = { title, children }
  const shown = open ? { title, children } : snapshot.current

  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    if (!mounted) return
    const timer = window.setTimeout(() => setMounted(false), 340)
    return () => window.clearTimeout(timer)
  }, [open, mounted])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => () => {
    window.clearTimeout(settleTimer.current)
    motion.current?.cancel()
  }, [])

  // Keep the sheet mounted while it slides out, starting from wherever a drag left it.
  useLayoutEffect(() => {
    if (!closing) return
    const element = sheet.current
    if (!element) return
    const shade = backdrop.current
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const start = window.getComputedStyle(element).transform
    const shadeStart = shade ? window.getComputedStyle(shade).opacity : '1'
    element.style.transform = ''
    if (shade) shade.style.opacity = ''
    if (reduced || !element.animate) {
      element.style.transform = 'translateY(105%)'
      if (shade) shade.style.opacity = '0'
      return
    }
    const animation = element.animate(
      [{ transform: start === 'none' ? 'translateY(0px)' : start }, { transform: 'translateY(105%)' }],
      { duration: 300, easing: 'cubic-bezier(.22,.7,.2,1)', fill: 'both' },
    )
    motion.current = animation
    shade?.animate([{ opacity: shadeStart }, { opacity: '0' }], { duration: 240, easing: 'ease', fill: 'both' })
    return () => {
      animation.cancel()
      motion.current = null
    }
  }, [closing])

  function resetDragStyles() {
    window.clearTimeout(settleTimer.current)
    const element = sheet.current
    const shade = backdrop.current
    element?.classList.remove('dragging')
    shade?.classList.remove('dragging')
    if (!element) return
    element.style.transition = ''
    element.style.transform = ''
    if (shade) {
      shade.style.transition = ''
      shade.style.opacity = ''
    }
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (!open || closing) return
    if (event.isPrimary === false) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const element = sheet.current
    if (!element) return
    motion.current?.cancel()
    resetDragStyles()
    drag.current = {
      startY: event.clientY,
      startT: performance.now(),
      dy: 0,
      height: Math.max(1, element.getBoundingClientRect().height),
    }
    element.classList.add('dragging')
    backdrop.current?.classList.add('dragging')

    const move = (native: PointerEvent) => {
      const state = drag.current
      if (!state) return
      const dy = Math.max(0, native.clientY - state.startY)
      state.dy = dy
      const progress = Math.min(1, dy / (state.height * 0.85))
      element.style.transform = `translateY(${dy}px)`
      if (backdrop.current) backdrop.current.style.opacity = String(1 - progress)
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
    }
    const end = (allowClose: boolean) => {
      cleanup()
      const state = drag.current
      drag.current = null
      // Keep the entrance keyframes from replaying when the drag class is removed.
      element.style.animation = 'none'
      element.classList.remove('dragging')
      if (backdrop.current) {
        backdrop.current.style.animation = 'none'
        backdrop.current.classList.remove('dragging')
      }
      if (!state) return
      const velocity = state.dy / Math.max(1, performance.now() - state.startT)
      if (allowClose && (state.dy > state.height * 0.24 || velocity > 0.45)) {
        // Leave the current transform in place; the exit animation continues from it.
        onClose()
        return
      }
      element.style.transition = 'transform .28s cubic-bezier(.22,.7,.2,1)'
      element.style.transform = ''
      if (backdrop.current) {
        backdrop.current.style.transition = 'opacity .24s ease'
        backdrop.current.style.opacity = '1'
      }
      settleTimer.current = window.setTimeout(() => {
        element.style.transition = ''
        if (backdrop.current) backdrop.current.style.transition = ''
      }, 300)
    }
    const finish = () => end(true)
    const cancel = () => end(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }

  if (!mounted) return null
  return <div className={`sheet-layer${closing ? ' closing' : ''}`}>
    <button ref={backdrop} className="sheet-backdrop" aria-label="关闭菜单" onClick={onClose} />
    <section ref={sheet} className={`bottom-sheet${closing ? ' closing' : ''}`} role="dialog" aria-modal="true" aria-label={shown.title ?? '操作菜单'}>
      <div className="sheet-grip" aria-hidden="true" onPointerDown={startDrag} />
      {shown.title && <header className="sheet-heading">
        <h2>{shown.title}</h2>
        <button className="icon-button" aria-label="关闭" onClick={onClose}><CloseIcon size={20} /></button>
      </header>}
      <div className="sheet-content">{shown.children}</div>
    </section>
  </div>
}

export function SheetItem({ icon, label, description, danger, disabled, onClick }: {
  icon: ReactNode
  label: string
  description?: string
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return <button className={`sheet-item${danger ? ' danger' : ''}${disabled ? ' disabled' : ''}`} disabled={disabled} onClick={onClick}>
    <span className="sheet-item-icon">{icon}</span>
    <span className="sheet-item-text">
      <span>{label}</span>
      {description && <small>{description}</small>}
    </span>
  </button>
}

export function NameDialog({ open, title, placeholder, confirmLabel = '确定', initial = '', onCancel, onConfirm }: {
  open: boolean
  title: string
  placeholder?: string
  confirmLabel?: string
  initial?: string
  onCancel: () => void
  onConfirm: (name: string) => Promise<void> | void
}) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    setName(initial)
    setError('')
    setBusy(false)
    const timer = window.setTimeout(() => field.current?.focus(), 60)
    return () => window.clearTimeout(timer)
  }, [open, initial])
  if (!open) return null
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    const value = name.trim()
    if (!value) { setError('请先填写名称'); return }
    setBusy(true)
    setError('')
    try {
      await onConfirm(value)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请重试')
      setBusy(false)
    }
  }
  return <div className="dialog-layer">
    <button className="sheet-backdrop" aria-label="取消" onClick={() => { if (!busy) onCancel() }} />
    <form className="dialog-card" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
      <h2>{title}</h2>
      <input ref={field} value={name} maxLength={60} placeholder={placeholder} aria-label={placeholder ?? title}
        onChange={event => setName(event.currentTarget.value)} />
      {error && <p className="dialog-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>取消</button>
        <button type="submit" className="solid-button" disabled={busy || !name.trim()}>{busy ? '请稍候…' : confirmLabel}</button>
      </div>
    </form>
  </div>
}

export function ConfirmDialog({ open, title, message, confirmLabel = '删除', danger = true, onCancel, onConfirm }: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  onCancel: () => void
  onConfirm: () => Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setBusy(false) }, [open])
  if (!open) return null
  return <div className="dialog-layer">
    <button className="sheet-backdrop" aria-label="取消" onClick={() => { if (!busy) onCancel() }} />
    <section className="dialog-card" role="alertdialog" aria-modal="true" aria-label={title}>
      <h2>{title}</h2>
      <p className="dialog-message">{message}</p>
      <div className="dialog-actions">
        <button type="button" className="ghost-button" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" className={`solid-button${danger ? ' danger' : ''}`} disabled={busy} onClick={async () => {
          setBusy(true)
          try { await onConfirm() } finally { setBusy(false) }
        }}>{busy ? '请稍候…' : confirmLabel}</button>
      </div>
    </section>
  </div>
}

export function Toast({ message }: { message: string }) {
  if (!message) return null
  return <div className="toast" role="status">{message}</div>
}
