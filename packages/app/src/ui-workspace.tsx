import { useState } from 'react'
import type { LeafContext } from '@leaf-agent/core'
import { DefaultBase } from './ui-base-default.js'
import { CheckIcon, ChevronRightIcon, FolderIcon, WorkspaceIcon } from './icons.js'
import {
  workspaceProviders,
  type WorkspaceStorageKind,
} from './workspace-providers.js'
import type { WorkspaceAvailability, WorkspaceHost, WorkspaceRecord } from './workspace-host.js'

export interface WorkspaceLauncherOptions {
  readonly host: WorkspaceHost
  readonly saved?: { record: WorkspaceRecord; permission: WorkspaceAvailability }
  readonly enter: (record: WorkspaceRecord) => Promise<void>
}

function WorkspaceLauncher({ host, saved, enter }: WorkspaceLauncherOptions) {
  const [mode, setMode] = useState<'resume' | 'create'>(saved ? 'resume' : 'create')
  const [name, setName] = useState('')
  const [storage, setStorage] = useState<WorkspaceStorageKind | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法打开工作区，请重试')
      setBusy(false)
    }
  }

  function create() {
    const trimmed = name.trim()
    if (!trimmed) { setError('请先给工作区起一个名字'); return }
    if (!storage) { setError('请选择设备存储或应用存储'); return }
    const provider = workspaceProviders.find(item => item.id === storage)
    if (!provider?.available()) { setError('当前环境无法使用这种存储方式'); return }
    void run(async () => {
      const record = await host.create(trimmed, { storage })
      await enter(record)
    })
  }

  function resume(record: WorkspaceRecord) {
    void run(async () => {
      const allowed = await host.authorize(record)
      if (!allowed) throw new Error('没有获得该文件夹的访问权限')
      host.setCurrent(record)
      await enter(record)
    })
  }

  const others = host.records().filter(record => record.id !== saved?.record.id)
  const ready = Boolean(name.trim() && storage)
  const anyAvailable = workspaceProviders.some(provider => provider.available())

  return <div className="launcher">
    <div className="launcher-orb" aria-hidden="true"><WorkspaceIcon size={40} /></div>
    <h1>Leaf Agent</h1>
    <p className="launcher-lead">先选择存储方式并给工作区命名。笔记以 Markdown 文件保存，所有读写都只发生在工作区内。</p>

    {mode === 'resume' && saved && <section className="launcher-card">
      <span className="launcher-label">上次的工作区</span>
      <h2>{saved.record.name}</h2>
      <p>{saved.permission === 'prompt'
        ? '浏览器需要你再次确认文件夹访问权限。'
        : saved.permission === 'denied'
          ? '这个文件夹的访问权限已被拒绝，可以重新授权或创建新的工作区。'
          : '准备继续使用上次的工作区。'}</p>
      <button className="solid-button wide" disabled={busy} onClick={() => resume(saved.record)}>
        {busy ? '正在打开…' : '打开工作区'}
      </button>
      {saved.permission === 'denied' && <p className="launcher-hint">如果系统没有再次询问权限，请在浏览器设置中允许本站读取文件夹。</p>}
      <button className="text-button" disabled={busy} onClick={() => { setMode('create'); setError('') }}>新建工作区</button>
    </section>}

    {mode === 'create' && <section className="launcher-card">
      <span className="launcher-label">创建受信任的工作区</span>
      <h2>给工作区命名</h2>
      <label className="launcher-field">
        <span>工作区名称</span>
        <input value={name} maxLength={48} placeholder="例如：我的笔记" aria-label="工作区名称" autoFocus
          onChange={event => setName(event.currentTarget.value)}
          onKeyDown={event => { if (event.key === 'Enter') create() }} />
      </label>
      <div className="launcher-modes" role="radiogroup" aria-label="存储方式">
        {workspaceProviders.map(provider => {
          const available = provider.available()
          const active = storage === provider.id
          return <button type="button" role="radio" aria-checked={active} key={provider.id}
            className={`launcher-mode${active ? ' active' : ''}`}
            disabled={busy || !available}
            onClick={() => { setStorage(provider.id); setError('') }}>
            <span className="launcher-mode-icon">{provider.id === 'folder' ? <FolderIcon size={20} /> : <WorkspaceIcon size={20} />}</span>
            <span className="launcher-mode-copy">
              <strong>{provider.label}</strong>
              <small>{available ? provider.description : '当前环境无法使用这种存储方式。'}</small>
            </span>
            <span className="launcher-mode-check" aria-hidden="true">{active && <CheckIcon size={16} />}</span>
          </button>
        })}
      </div>
      <button className="solid-button wide" disabled={busy || !ready} onClick={create}>
        {busy ? '正在创建工作区…' : '创建工作区'}
      </button>
      {!storage && anyAvailable && <p className="launcher-hint">必须选择一种存储方式，应用不会自动决定笔记保存在哪里。</p>}
      {!anyAvailable && <p className="launcher-error" role="alert">当前环境既不能选择文件夹，也不支持应用存储，无法保存笔记。</p>}
      {saved && <button className="text-button" disabled={busy} onClick={() => { setMode('resume'); setError('') }}>返回上次的工作区</button>}
    </section>}

    {error && <p className="launcher-error" role="alert">{error}</p>}

    {others.length > 0 && <section className="launcher-recents">
      <span className="launcher-label">其他工作区</span>
      {others.map(record => <button key={record.id} className="launcher-recent" disabled={busy} onClick={() => resume(record)}>
        <span><strong>{record.name}</strong><small>{new Date(record.createdAt).toLocaleDateString('zh-CN')} 创建</small></span>
        <ChevronRightIcon size={16} />
      </button>)}
    </section>}
  </div>
}

export function workspaceLauncherPlugin(ctx: LeafContext, options: WorkspaceLauncherOptions) {
  ctx.ui.registerBase(<DefaultBase><WorkspaceLauncher {...options} /></DefaultBase>, { fallback: true })
}
