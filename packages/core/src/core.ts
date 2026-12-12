import { Context, type Component } from 'cordis'
import type { ReactNode } from 'react'

export interface SlotEntry {
  readonly id: number
  readonly content: ReactNode
}

/** A host-defined location where third-party plugins may mount DOM content. */
export interface UIPlacement {
  readonly name: string
  readonly label: string
  readonly description: string
}

/**
 * Renders plugin UI into a host-provided container. Return a cleanup function
 * to remove listeners, timers or other resources when the mount is detached.
 */
export type UIMount = (container: HTMLElement) => void | (() => void)

export interface UIMountEntry {
  readonly id: number
  readonly render: UIMount
  readonly className?: string
  /** Apply the host's shared plugin-UI stylesheet to this mount. */
  readonly publicStyles: boolean
}

export interface UIMountOptions {
  /** Extra class added to the per-plugin mount wrapper. */
  readonly className?: string
  /** Opt into the host's shared plugin-UI styles (cards, buttons, text). */
  readonly publicStyles?: boolean
}

export interface UIService {
  registerSlot(name: string, content: ReactNode): () => void
  getSlot(name: string): readonly SlotEntry[]
  /** The most recently registered replacement takes precedence over any fallback. */
  registerBase(content: ReactNode, options?: { fallback?: boolean }): () => void
  getBase(): SlotEntry | undefined
  subscribe(listener: () => void): () => void
  /** Placements advertised by the host app. Third-party plugins only read this. */
  readonly placements: readonly UIPlacement[]
  /** Host-only: advertise a DOM placement. */
  registerPlacement(placement: UIPlacement): () => void
  /**
   * Register DOM content at a host placement, or at any element the plugin
   * chooses. A string name is not restricted to the advertised placements;
   * it renders only where the host mounts a matching DomSlot. Passing an
   * element attaches a managed wrapper immediately and removes it on dispose.
   */
  registerMount(target: string | HTMLElement, render: UIMount, options?: UIMountOptions): () => void
  /** Stable snapshot of the current DOM mounts for a placement. */
  getMounts(name: string): readonly UIMountEntry[]
}

declare module 'cordis' {
  interface Context {
    ui: UIService
  }
}

export type LeafContext = Context

export function createLeafCore() {
  const ctx = new Context()
  const slots = new Map<string, readonly SlotEntry[]>()
  const mounts = new Map<string, readonly UIMountEntry[]>()
  const empty: readonly SlotEntry[] = Object.freeze([])
  const emptyMounts: readonly UIMountEntry[] = Object.freeze([])
  const listeners = new Set<() => void>()
  const services = new WeakMap<Context, UIService>()
  const bases: { id: number; content: ReactNode; fallback: boolean }[] = []
  const placements: UIPlacement[] = []
  let placementSnapshot: readonly UIPlacement[] = Object.freeze([])
  let base: SlotEntry | undefined
  let nextId = 0

  function notify() {
    for (const listener of listeners) listener()
  }

  function updatePlacements() {
    placementSnapshot = Object.freeze([...placements])
    notify()
  }

  function updateBase() {
    const latestFirst = [...bases].reverse()
    const next = latestFirst.find(item => !item.fallback) ?? latestFirst[0]
    if (next === base) return
    base = next
    notify()
  }

  function update(name: string, entries: SlotEntry[]) {
    if (entries.length) slots.set(name, Object.freeze(entries))
    else slots.delete(name)
    notify()
  }

  ctx.reflect.accessor('ui', {
    get() {
      const owner = this
      const cached = services.get(owner)
      if (cached) return cached
      const service: UIService = {
        getSlot: name => slots.get(name) ?? empty,
        getBase: () => base,
        registerBase: (content, options = {}) => owner.effect(() => {
          const entry = { id: nextId++, content, fallback: options.fallback ?? false }
          bases.push(entry)
          updateBase()
          return () => {
            const index = bases.indexOf(entry)
            if (index >= 0) bases.splice(index, 1)
            updateBase()
          }
        }),
        registerSlot: (name, content) => owner.effect(() => {
          const entry = { id: nextId++, content }
          update(name, [...service.getSlot(name), entry])
          return () => update(name, service.getSlot(name).filter(item => item !== entry))
        }),
        get placements() {
          return placementSnapshot
        },
        registerPlacement: placement => owner.effect(() => {
          const name = typeof placement?.name === 'string' ? placement.name.trim() : ''
          if (!name) throw new TypeError('UI placement name is required')
          const entry: UIPlacement = Object.freeze({
            name,
            label: typeof placement.label === 'string' && placement.label.trim()
              ? placement.label.trim()
              : name,
            description: typeof placement.description === 'string' ? placement.description.trim() : '',
          })
          const previous = placements.findIndex(item => item.name === name)
          if (previous >= 0) placements.splice(previous, 1)
          placements.push(entry)
          updatePlacements()
          return () => {
            const index = placements.indexOf(entry)
            if (index >= 0) placements.splice(index, 1)
            updatePlacements()
          }
        }),
        registerMount: (target, render, options = {}) => owner.effect(() => {
          if (typeof render !== 'function') throw new TypeError('UI mount renderer must be a function')
          const className = typeof options?.className === 'string' ? options.className.trim() : ''
          const publicStyles = options?.publicStyles === true
          const classes = `leaf-ui-mount${publicStyles ? ' leaf-ui-public' : ''}${className ? ` ${className}` : ''}`

          // Arbitrary position: the plugin supplies the element; the host
          // manages the wrapper and its cleanup.
          if (typeof target !== 'string') {
            if (!target || typeof target.append !== 'function' || !target.ownerDocument) {
              throw new TypeError('UI mount target must be a placement name or HTMLElement')
            }
            const mount = target.ownerDocument.createElement('div')
            mount.className = classes
            target.append(mount)
            let cleanup: void | (() => void) = undefined
            try {
              cleanup = render(mount)
            } catch (error) {
              console.error('[leaf-ui] mount failed', error)
              const message = target.ownerDocument.createElement('p')
              message.className = 'leaf-ui-mount-error'
              message.textContent = '界面插件渲染失败'
              mount.replaceChildren(message)
            }
            return () => {
              if (typeof cleanup === 'function') {
                try { cleanup() } catch (error) { console.error('[leaf-ui] cleanup failed', error) }
              }
              mount.remove()
            }
          }

          const key = target.trim()
          if (!key) throw new TypeError('UI mount name is required')
          const entry: UIMountEntry = Object.freeze({
            id: nextId++,
            render,
            publicStyles,
            ...(className ? { className } : {}),
          })
          const next = Object.freeze([...(mounts.get(key) ?? []), entry])
          mounts.set(key, next)
          notify()
          return () => {
            const current = mounts.get(key)
            if (!current) return
            const filtered = current.filter(item => item !== entry)
            if (filtered.length) mounts.set(key, Object.freeze(filtered))
            else mounts.delete(key)
            notify()
          }
        }),
        getMounts: name => mounts.get(name) ?? emptyMounts,
        subscribe: listener => owner.effect(() => {
          const forward = () => listener()
          listeners.add(forward)
          return () => { listeners.delete(forward) }
        }),
      }
      services.set(owner, service)
      return service
    },
  })
  return { ctx, stop: () => ctx.fiber.dispose() }
}

export type LeafCore = ReturnType<typeof createLeafCore>

export function loadPlugin<P extends Component>(ctx: LeafContext, plugin: P, ...args: Component.Args<P>) {
  return ctx.use(plugin, ...args)
}
