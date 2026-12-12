import {
  createContext, Fragment, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode,
} from 'react'
import { createRoot } from 'react-dom/client'
import type { LeafContext } from './core.js'

const CordisContext = createContext<LeafContext | null>(null)

export function CordisProvider({ ctx, children }: { ctx: LeafContext; children: ReactNode }) {
  return <CordisContext.Provider value={ctx}>{children}</CordisContext.Provider>
}

export function useCordis(): LeafContext {
  const ctx = useContext(CordisContext)
  if (!ctx) throw new Error('useCordis requires a CordisProvider')
  return ctx
}

export function BaseUI() {
  const ctx = useCordis()
  const ui = ctx.ui
  const snapshot = () => ui.getBase()
  const entry = useSyncExternalStore(ui.subscribe, snapshot, snapshot)
  return <>{entry && <CordisProvider key={entry.id} ctx={ctx}>{entry.content}</CordisProvider>}</>
}

export function Slot({ name }: { name: string }) {
  const ctx = useCordis()
  const ui = ctx.ui
  const snapshot = () => ui.getSlot(name)
  const entries = useSyncExternalStore(ui.subscribe, snapshot, snapshot)
  return <>{entries.map(({ id, content }) => <CordisProvider key={id} ctx={ctx}>{content}</CordisProvider>)}</>
}

/**
 * A host placement for third-party DOM content. Plugins register through
 * `ctx.ui.registerMount(name, render)`; React never receives their elements.
 */
export function DomSlot({ name, className }: { name: string; className?: string }) {
  const ctx = useCordis()
  const ui = ctx.ui
  const snapshot = () => ui.getMounts(name)
  const entries = useSyncExternalStore(ui.subscribe, snapshot, snapshot)
  const host = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const container = host.current
    if (!container) return
    container.replaceChildren()
    const cleanups: Array<() => void> = []
    for (const entry of entries) {
      const mount = document.createElement('div')
      mount.className = `leaf-ui-mount${entry.publicStyles ? ' leaf-ui-public' : ''}${entry.className ? ` ${entry.className}` : ''}`
      mount.dataset.mountId = String(entry.id)
      container.append(mount)
      try {
        const cleanup = entry.render(mount)
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      } catch (error) {
        console.error(`[leaf-ui] mount failed in ${name}`, error)
        const message = document.createElement('p')
        message.className = 'leaf-ui-mount-error'
        message.textContent = '界面插件渲染失败'
        mount.replaceChildren(message)
      }
    }
    return () => {
      for (const cleanup of cleanups.reverse()) {
        try { cleanup() } catch (error) { console.error(`[leaf-ui] cleanup failed in ${name}`, error) }
      }
      container.replaceChildren()
    }
  }, [entries, name])

  return <div ref={host} className={`leaf-ui-slot${className ? ` ${className}` : ''}`} data-ui-slot={name} />
}

export function mountLeaf(ctx: LeafContext, container: Element, content: ReactNode) {
  return ctx.effect(() => {
    const root = createRoot(container)
    root.render(<CordisProvider ctx={ctx}>{content}</CordisProvider>)
    return () => root.unmount()
  })
}
