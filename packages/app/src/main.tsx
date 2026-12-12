import { StrictMode } from 'react'
import { BaseUI, createLeafCore, loadPlugin, mountLeaf, type LeafContext } from '@leaf-agent/core'
import { WorkspaceIcon } from './icons.js'
import { defaultTheme } from './theme-default.js'
import { DefaultBase } from './ui-base-default.js'
import { editorPlugin } from './ui-editor.js'
import { pluginHostPlugin } from './plugin-manager.js'
import { workspaceLauncherPlugin } from './ui-workspace.js'
import { createWorkspaceHost, type WorkspaceRecord } from './workspace-host.js'
import { workspaceStoragePlugin } from './workspace-storage.js'

function Application() {
  return <BaseUI />
}

function OpeningWorkspace() {
  return <DefaultBase>
    <div className="app-splash" role="status" aria-live="polite">
      <div className="launcher-orb" aria-hidden="true"><WorkspaceIcon size={40} /></div>
      <p>正在打开工作区…</p>
    </div>
  </DefaultBase>
}

/** Shown while the last workspace loads so onboarding never flashes over a resumed session. */
const openingPlugin = {
  apply(ctx: LeafContext) {
    ctx.ui.registerBase(<OpeningWorkspace />, { fallback: true })
  },
}

async function startApp() {
  const container = document.getElementById('root')
  if (!container) throw new Error('App root element not found')
  const core = createLeafCore()
  try {
    const host = await createWorkspaceHost()
    await loadPlugin(core.ctx, defaultTheme)

    const saved = host.current()
    const permission = saved ? await host.permission(saved) : undefined
    let starting: Promise<void> | undefined

    function enter(record: WorkspaceRecord) {
      if (starting) return starting
      starting = (async () => {
        await loadPlugin(core.ctx, workspaceStoragePlugin, { directory: record.directory, name: record.name })
        await loadPlugin(core.ctx, editorPlugin, { workspace: { id: record.id, name: record.name, storage: record.storage, host } })
        await loadPlugin(core.ctx, pluginHostPlugin)
      })().catch(error => {
        starting = undefined
        throw error
      })
      return starting
    }

    const resumable = saved && permission === 'granted' ? saved : undefined
    if (!resumable) {
      await loadPlugin(core.ctx, workspaceLauncherPlugin, {
        host,
        saved: saved && permission !== 'granted' ? { record: saved, permission: permission ?? 'denied' } : undefined,
        enter,
      })
    } else {
      await loadPlugin(core.ctx, openingPlugin)
    }
    mountLeaf(core.ctx, container, <StrictMode><Application /></StrictMode>)
    core.ctx.effect(() => {
      const onHide = (event: PageTransitionEvent) => { if (!event.persisted) void core.stop() }
      window.addEventListener('pagehide', onHide)
      return () => window.removeEventListener('pagehide', onHide)
    })

    if (resumable) {
      await enter(resumable).catch(async error => {
        console.error('Failed to open the last workspace', error)
        await loadPlugin(core.ctx, workspaceLauncherPlugin, {
          host,
          saved: { record: resumable, permission: 'granted' },
          enter,
        })
      })
    }
  } catch (error) {
    await core.stop()
    throw error
  }
}

void startApp().catch(error => {
  console.error('Failed to start Leaf-Agent', error)
  const container = document.getElementById('root')
  if (container) container.textContent = '应用启动失败，请查看控制台。'
})
