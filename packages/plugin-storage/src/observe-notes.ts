import type { Context } from 'cordis'
import type { Note } from './index.js'

export interface NotesObservation {
  readonly ready: Promise<void>
  readonly dispose: () => void
}

export function observeNotes(ctx: Context, listener: (notes: readonly Note[]) => void): NotesObservation {
  const storage = ctx.storage
  if (!storage) throw new Error('observeNotes requires the storage service')

  let active = true
  let updated = false
  const dispose = ctx.effect(() => {
    const off = ctx.on('notes:updated', notes => {
      if (!active) return
      updated = true
      listener(notes)
    })
    return () => {
      active = false
      off()
    }
  })

  const ready = (async () => {
    try {
      const initial = await storage.getNotes()
      if (active && !updated) listener(initial)
    } catch (error) {
      dispose()
      throw error
    }
  })()
  return { ready, dispose }
}
