import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { create } from 'zustand'
import { DomSlot, Slot, useCordis, type LeafContext, type UIPlacement } from '@leaf-agent/core'
import { flushSync } from 'react-dom'
import { DefaultBase } from './ui-base-default.js'
import { observeNotes } from '@leaf-agent/plugin-storage'
import { Tasks } from './tasks.js'
import type { WorkspaceNote, WorkspaceStorageService, HistoryVersion } from './workspace-storage.js'
import type { WorkspaceHost } from './workspace-host.js'
import { workspaceProviders, type WorkspaceStorageKind } from './workspace-providers.js'
import { BottomSheet, SheetItem, NameDialog, ConfirmDialog, Toast } from './ui-sheet.js'
import { PluginsPanel, type PluginsView } from './ui-plugins.js'
import { exportMarkdown, exportPdf, exportPng, shareNote } from './export-note.js'
import { MarkdownView } from './ui-markdown.js'
import {
  DrawingPad, EditorDock, imageFileToDataUrl, useKeyboardOpen, type FormatKind,
} from './ui-editor-tools.js'
import { RichEditor, type RichEditorHandle } from './ui-rich-editor.js'
import {
  applyAlign, applyBlock, applyInline, applyTextStyle, plainText, toggleTodo,
  type BlockKind, type TextChange, type TextAlign,
} from './editor-text.js'
import {
  AllNotesIcon, CheckIcon, ChevronLeftIcon, CloseIcon,
  CopyIcon, DownloadIcon, EyeIcon, FilePlusIcon, FileTextIcon, FolderIcon, FolderPlusIcon,
  HeartIcon, HistoryIcon, ImageIcon, MenuIcon, MergeIcon, MoreIcon, MoveIcon, NotesTabIcon, PencilIcon,
  PhotosTabIcon, PluginIcon, PlusIcon, SearchIcon, SettingsIcon, ShareIcon, TrashIcon, WorkspaceIcon,
} from './icons.js'

declare global {
  interface Window { __leafBack?: () => boolean }
}

type AppPage = 'notes' | 'tasks' | 'features' | 'photos'
type SwipeMode = 'pending' | 'page-forward' | 'page-back' | 'page-edge' | 'sidebar-open' | 'sidebar-close' | 'none'
type SwipeGesture = {
  mode: SwipeMode
  source: 'main' | 'drawer'
  startX: number
  startY: number
  startT: number
  width: number
  dx: number
  vx: number
  page: AppPage
}
type Category = { kind: 'all' } | { kind: 'favorites' } | { kind: 'folder'; name: string }
type DrawerPage = 'main' | 'export' | 'move' | 'merge' | 'history'
type DialogKind = 'folder' | 'move-folder' | 'workspace' | null

/**
 * Places the App exposes to third-party DOM UI. Keep the names stable: plugin
 * packages refer to them as plain strings in `ctx.ui.registerMount()`.
 */
export const APP_UI_PLACEMENTS: readonly UIPlacement[] = Object.freeze([
  {
    name: 'plugin-cards',
    label: '功能卡片页',
    description: '首页与图片页之间的独立页面，用来放大卡片或面板。只有至少一个插件注册卡片时，这个页面和底部入口才会出现；没有卡片时完全隐藏。',
  },
  {
    name: 'home-top',
    label: '首页顶部',
    description: '标题栏与笔记列表之间。适合状态、提示或插件入口；可选用宿主公共样式。',
  },
  {
    name: 'sidebar-extra',
    label: '侧边栏底部',
    description: '侧边栏工作区卡片上方。适合插件入口、快捷操作或状态。',
  },
  {
    name: 'settings-top',
    label: '设置页顶部',
    description: '设置菜单上方。适合插件状态、说明或自己的设置入口。',
  },
])

export interface EditorOptions {
  readonly workspace: { readonly id: string; readonly name: string; readonly storage: 'folder' | 'private'; readonly host: WorkspaceHost }
}

const useNotes = create<readonly WorkspaceNote[]>(() => [])

function draft(note?: WorkspaceNote, folder = '') {
  return {
    id: note?.id,
    title: note?.title ?? '',
    content: note?.content ?? '',
    folder: note?.folder ?? folder,
    dirty: false,
  }
}

function categoryLabel(category: Category) {
  if (category.kind === 'all') return '全部'
  if (category.kind === 'favorites') return '喜欢'
  return category.name
}

function sameCategory(a: Category, b: Category) {
  if (a.kind !== b.kind) return false
  return a.kind !== 'folder' || b.kind !== 'folder' || a.name === b.name
}

export async function editorPlugin(ctx: LeafContext, options: EditorOptions) {
  await observeNotes(ctx, notes => useNotes.setState(notes as readonly WorkspaceNote[], true)).ready
  for (const placement of APP_UI_PLACEMENTS) ctx.ui.registerPlacement(placement)
  ctx.ui.registerBase(<DefaultBase><Notes workspace={options.workspace} /></DefaultBase>, { fallback: true })
}

editorPlugin.inject = ['storage']

function Notes({ workspace }: { workspace: EditorOptions['workspace'] }) {
  const ctx = useCordis()
  const storage = ctx.storage as WorkspaceStorageService
  const notes = useNotes()
  const folders = storage.folders()
  const current = useRef(draft())
  const pending = useRef<Promise<boolean> | null>(null)
  const [, refresh] = useState(0)
  const [status, setStatus] = useState('')
  const [preview, setPreview] = useState(false)
  const [writing, setWriting] = useState(false)
  const keyboard = useKeyboardOpen()
  const [dockPanel, setDockPanel] = useState<'text' | null>(null)
  const autoTextPanel = useRef(false)
  const hadSelection = useRef(false)
  const [imageMenu, setImageMenu] = useState(false)
  const [drawingOpen, setDrawingOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)
  const captureImage = useRef(false)
  const editorRef = useRef<RichEditorHandle>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const recorderChunks = useRef<Blob[]>([])
  const recorderStream = useRef<MediaStream | null>(null)
  const recorderTimer = useRef<number | undefined>(undefined)
  const bodyHistory = useRef({ values: [''], index: 0 })
  const historyTools = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<AppPage>('notes')
  const [settingsView, setSettingsView] = useState<PluginsView>('menu')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSearchOpen, setSettingsSearchOpen] = useState(false)
  const [settingsQuery, setSettingsQuery] = useState('')
  const settingsSearchInput = useRef<HTMLInputElement>(null)
  const settingsBody = useRef<HTMLDivElement>(null)
  const settingsPage = useRef<HTMLElement>(null)
  const settingsClosing = useRef(false)
  const pendingSwap = useRef<'push' | 'pop' | null>(null)
  const swapMotion = useRef<Animation | null>(null)
  const [category, setCategory] = useState<Category>({ kind: 'all' })
  const [sidebar, setSidebar] = useState(false)
  const [sidebarMenu, setSidebarMenu] = useState(false)
  const [workspaceSheet, setWorkspaceSheet] = useState(false)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceStorageKind | null>(null)
  const [opened, setOpened] = useState(false)
  const closing = useRef(false)
  const isNew = useRef(false)
  const origin = useRef<HTMLElement | null>(null)
  const clickedBounds = useRef<DOMRect | null>(null)
  const panel = useRef<HTMLElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const cards = useRef(new Map<string, HTMLButtonElement>())
  const motion = useRef<Animation | null>(null)
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  const pager = useRef<HTMLDivElement | null>(null)
  const sidebarEl = useRef<HTMLElement | null>(null)
  const backdropEl = useRef<HTMLButtonElement | null>(null)
  const settleTimer = useRef<number | undefined>(undefined)
  const swipe = useRef<SwipeGesture | null>(null)
  const suppressClick = useRef(0)
  const notesTitleEl = useRef<HTMLSpanElement | null>(null)
  const featuresTitleEl = useRef<HTMLSpanElement | null>(null)
  const photosTitleEl = useRef<HTMLSpanElement | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const backHandler = useRef<() => boolean>(() => false)
  const [drawer, setDrawer] = useState<DrawerPage | null>(null)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [confirm, setConfirm] = useState<null | { title: string; message: string; label: string; action: () => Promise<void> | void }>(null)
  const [versions, setVersions] = useState<readonly HistoryVersion[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [toast, setToast] = useState('')
  const hasCards = useSyncExternalStore(
    ctx.ui.subscribe,
    () => ctx.ui.getMounts('plugin-cards').length + ctx.ui.getSlot('plugin-cards').length > 0,
    () => false,
  )
  const entry = current.current
  const term = query.trim().toLowerCase()
  const settingsTitle = settingsView === 'menu' ? '设置'
    : settingsView === 'appearance' ? '外观'
    : settingsView === 'gateway' ? 'AI 网关'
    : settingsView === 'builtin' ? '内置插件'
    : settingsView === 'shizuku' ? 'Shizuku 授权'
    : settingsView === 'slots' ? '界面插槽'
    : '第三方插件'
  const currentNote = entry.id ? notes.find(note => note.id === entry.id) : undefined
  const favorite = currentNote?.favorite ?? false
  const matches = notes
    .filter(note => category.kind === 'all' ? true : category.kind === 'favorites' ? note.favorite : note.folder === category.name)
    .filter(note => !term || note.title.toLowerCase().includes(term) || plainText(note.content).toLowerCase().includes(term))

  function showToast(message: string) {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2800)
  }

  function openSettings() {
    setSidebar(false)
    setSettingsView('menu')
    setSettingsSearchOpen(false)
    setSettingsQuery('')
    setSettingsOpen(true)
  }

  async function closeSettings() {
    if (settingsClosing.current) return
    settingsClosing.current = true
    setSettingsSearchOpen(false)
    setSettingsQuery('')
    const layer = settingsPage.current
    if (layer?.animate && !reducedMotion()) {
      const animation = layer.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }],
        { duration: 280, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' },
      )
      try { await animation.finished } catch { /* cancelled by unmount */ }
    }
    settingsClosing.current = false
    setSettingsOpen(false)
  }

  function settingsBack() {
    setSettingsSearchOpen(false)
    setSettingsQuery('')
    if (settingsView !== 'menu') {
      pendingSwap.current = 'pop'
      setSettingsView('menu')
    } else {
      void closeSettings()
    }
  }

  /** The settings page is a real layer: it slides in from the right edge and
   *  slides back out, leaving the notes home untouched underneath. */
  useLayoutEffect(() => {
    if (!settingsOpen) return
    const layer = settingsPage.current
    if (!layer?.animate || reducedMotion()) return
    layer.animate(
      [{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }],
      { duration: 320, easing: 'cubic-bezier(.32,.72,0,1)' },
    )
  }, [settingsOpen])

  /** Menu ↔ subpage inside the settings layer keeps a short directional nudge. */
  useLayoutEffect(() => {
    const kind = pendingSwap.current
    pendingSwap.current = null
    if (!kind || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const target = settingsBody.current
    if (!target?.animate) return
    const frames = kind === 'push'
      ? [{ opacity: .3, transform: 'translateX(20px)' }, { opacity: 1, transform: 'none' }]
      : [{ opacity: .3, transform: 'translateX(-20px)' }, { opacity: 1, transform: 'none' }]
    swapMotion.current?.cancel()
    swapMotion.current = target.animate(frames, {
      duration: 200,
      easing: 'cubic-bezier(.22,.7,.2,1)',
    })
  }, [settingsView])

  useEffect(() => {
    if (keyboard) return
    autoTextPanel.current = false
    hadSelection.current = false
    setDockPanel(null)
  }, [keyboard])

  useEffect(() => () => {
    window.clearTimeout(toastTimer.current)
    window.clearTimeout(settleTimer.current)
  }, [])

  useEffect(() => {
    if (hasCards || page !== 'features') return
    setPage('notes')
    const element = pager.current
    if (element) {
      element.classList.remove('dragging')
      element.style.transition = ''
      element.style.transform = ''
    }
    clearTitleStyles()
  }, [hasCards, page])

  useEffect(() => {
    if (!sidebar) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sidebarMenu && !workspaceSheet && !dialog && !confirm) setSidebar(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [sidebar, sidebarMenu, workspaceSheet, dialog, confirm])

  useEffect(() => {
    if (!settingsSearchOpen) return
    settingsSearchInput.current?.focus({ preventScroll: true })
  }, [settingsSearchOpen])

  async function transition(source: HTMLElement | null, reverse: boolean) {
    const page = panel.current
    if (!source || !page?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const visible = window.getComputedStyle(page)
    const start = { clipPath: visible.clipPath, opacity: visible.opacity, backgroundColor: visible.backgroundColor }
    motion.current?.cancel()
    const small = (!reverse && clickedBounds.current) || source.getBoundingClientRect()
    const full = page.getBoundingClientRect()
    if (!small.width || !small.height || !full.width || !full.height) return
    const sourceStyle = window.getComputedStyle(source)
    const radius = source === add.current ? `${small.width / 2}px` : sourceStyle.borderTopLeftRadius
    const compact = {
      clipPath: `inset(${small.top - full.top}px ${full.right - small.right}px ${full.bottom - small.bottom}px ${small.left - full.left}px round ${radius})`,
      backgroundColor: sourceStyle.backgroundColor,
    }
    const expanded = { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: '1', backgroundColor: visible.backgroundColor }
    const atSource = { ...compact, opacity: '0' }
    const surface = { ...compact, opacity: '1', offset: reverse ? 0.9 : 0.1 }
    const animation = page.animate(reverse ? [start.clipPath === 'none' ? expanded : start, surface, atSource] : [atSource, surface, expanded], {
      duration: reverse ? 310 : 360, easing: 'cubic-bezier(.22,.7,.2,1)', fill: 'both',
    })
    motion.current = animation
    try { await animation.finished } catch { return }
    // The closing frame stays transparent until React unmounts the dialog.
    if (!reverse && motion.current === animation) {
      animation.cancel()
      motion.current = null
    }
  }

  useLayoutEffect(() => {
    if (!opened) return
    let active = true
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    void transition(origin.current, false).then(() => {
      if (active && !closing.current && !panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true })
    })
    return () => {
      active = false
      motion.current?.cancel()
      motion.current = null
      document.body.style.overflow = previous
    }
  }, [opened])

  function open(source: HTMLElement | null, note?: WorkspaceNote) {
    stopRecording()
    isNew.current = !note
    const folder = note?.folder ?? (category.kind === 'folder' ? category.name : '')
    current.current = draft(note, folder)
    bodyHistory.current = { values: [note?.content ?? ''], index: 0 }
    clickedBounds.current = source?.getBoundingClientRect() ?? null
    origin.current = source
    closing.current = false
    setStatus('')
    setPreview(false)
    setWriting(false)
    setDockPanel(null)
    autoTextPanel.current = false
    hadSelection.current = false
    setImageMenu(false)
    setDrawingOpen(false)
    setRecording(false)
    setDrawer(null)
    setToast('')
    setSidebar(false)
    setWorkspaceSheet(false)
    window.history.pushState({ leafEditor: true }, '')
    setOpened(true)
  }

  function flush(): Promise<boolean> {
    if (pending.current) return pending.current
    if (!entry.dirty) return Promise.resolve(true)
    setStatus('')
    pending.current = (async () => {
      try {
        while (entry.dirty) {
          entry.dirty = false
          const data = { title: entry.title, content: entry.content }
          const saved = entry.id ? await storage.updateNote(entry.id, data) : await storage.createNote(data, entry.folder)
          if (!saved) throw new Error('原笔记不存在')
          entry.id = saved.id
          entry.folder = saved.folder
        }
        setStatus('')
        return true
      } catch (error) {
        entry.dirty = true
        setStatus(`未保存：${error instanceof Error ? error.message : '写入失败'}`)
        return false
      } finally {
        pending.current = null
        refresh(n => n + 1)
      }
    })()
    return pending.current
  }

  async function close() {
    if (closing.current) return
    stopRecording()
    closing.current = true
    if (!await flush()) {
      closing.current = false
      window.history.pushState({ leafEditor: true }, '')
      return
    }
    if (isNew.current && entry.id && !entry.title.trim() && !entry.content.trim()) {
      try {
        await storage.deleteNote(entry.id)
        entry.id = undefined
      } catch {
        setStatus('空白草稿清理失败，请再次返回重试')
        closing.current = false
        window.history.pushState({ leafEditor: true }, '')
        return
      }
    }
    if (entry.id && !cards.current.has(entry.id)) setQuery('')
    refresh(n => n + 1)
    // Storage notifications must render the destination card before measuring it.
    await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
    const target = entry.id ? cards.current.get(entry.id) : add.current
    const bounds = target?.getBoundingClientRect()
    if (bounds && (bounds.bottom <= 0 || bounds.top >= window.innerHeight)) {
      target?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
      await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))
    }
    await transition(target ?? origin.current, true)
    flushSync(() => setOpened(false))
    closing.current = false
    target?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!opened) return
    const back = () => { void close() }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  })

  function input(field: 'title' | 'content', value: string) {
    if (closing.current) return
    entry[field] = value
    if (field === 'content') {
      const history = bodyHistory.current
      if (history.values[history.index] !== value) {
        history.values = history.values.slice(Math.max(0, history.index - 98), history.index + 1)
        history.values.push(value)
        history.index = history.values.length - 1
      }
    }
    refresh(n => n + 1)
    if (!entry.id && !pending.current && !entry.title.trim() && !entry.content.trim()) return
    entry.dirty = true
    void flush()
  }

  function togglePreview() {
    if (preview) {
      setPreview(false)
      hadSelection.current = false
      autoTextPanel.current = false
      window.setTimeout(() => editorRef.current?.focus(), 0)
      return
    }
    setPreview(true)
    setWriting(false)
    setDockPanel(null)
    hadSelection.current = false
    autoTextPanel.current = false
  }

  function transform(run: (text: string, start: number, end: number) => TextChange) {
    editorRef.current?.transform(run)
  }

  function selectText(selected: boolean) {
    if (selected && !hadSelection.current && !preview && keyboard && !drawingOpen) {
      setDockPanel(panel => {
        if (panel) return panel
        autoTextPanel.current = true
        return 'text'
      })
    }
    if (!selected && autoTextPanel.current) {
      autoTextPanel.current = false
      setDockPanel(panel => panel === 'text' ? null : panel)
    }
    hadSelection.current = selected
  }

  function formatText(kind: FormatKind) {
    const tags: Partial<Record<FormatKind, [string, string]>> = {
      bold: ['strong', '文字'],
      italic: ['em', '文字'],
      strike: ['del', '文字'],
      code: ['code', '代码'],
    }
    const blocks: Partial<Record<FormatKind, BlockKind>> = {
      heading: 'heading', bullet: 'bullet', ordered: 'ordered', quote: 'quote',
    }
    transform((text, start, end) => {
      const tag = tags[kind]
      if (tag) return applyInline(text, start, end, tag[0], tag[1])
      const block = blocks[kind]
      return block ? applyBlock(text, start, end, block) : { text, start, end }
    })
  }

  function colorText(value: string | null) {
    transform((text, start, end) => applyTextStyle(text, start, end, 'color', value))
  }

  function highlightText(value: string | null) {
    transform((text, start, end) => applyTextStyle(text, start, end, 'highlight', value))
  }

  function alignText(value: TextAlign) {
    transform((text, start, end) => applyAlign(text, start, end, value))
  }

  function insertTodo() {
    transform((text, start, end) => toggleTodo(text, start, end))
  }

  function stopRecording() {
    window.clearTimeout(recorderTimer.current)
    const media = recorder.current
    recorder.current = null
    if (media && media.state !== 'inactive') media.stop()
  }

  async function toggleVoice() {
    if (recording) { stopRecording(); return }
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('当前环境无法录音')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type))
      const media = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream)
      recorderStream.current = stream
      recorderChunks.current = []
      media.ondataavailable = event => { if (event.data.size) recorderChunks.current.push(event.data) }
      media.onstop = () => {
        const tracks = recorderStream.current
        recorderStream.current = null
        tracks?.getTracks().forEach(track => track.stop())
        const chunks = recorderChunks.current
        recorderChunks.current = []
        setRecording(false)
        if (!chunks.length) { showToast('没有录到声音'); return }
        void insertAudio(new Blob(chunks, { type: media.mimeType || 'audio/webm' }))
      }
      media.start()
      recorder.current = media
      setRecording(true)
      showToast('正在录音，再点一次结束')
      recorderTimer.current = window.setTimeout(stopRecording, 5 * 60 * 1000)
    } catch (error) {
      setRecording(false)
      showToast(error instanceof Error ? error.message : '无法启动录音')
    }
  }

  async function insertAudio(blob: Blob) {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error ?? new Error('读取录音失败'))
        reader.readAsDataURL(blob)
      })
      editorRef.current?.insertBlock(`<audio controls src="${dataUrl}"></audio>`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '录音插入失败')
    }
  }

  function chooseImage(camera: boolean) {
    setImageMenu(false)
    captureImage.current = camera
    const element = imageInput.current
    if (!element) return
    if (camera) element.setAttribute('capture', 'environment')
    else element.removeAttribute('capture')
    element.value = ''
    element.click()
  }

  async function insertImageFile(file: File | undefined) {
    if (!file) return
    try {
      const dataUrl = await imageFileToDataUrl(file)
      editorRef.current?.insertBlock(`<img src="${dataUrl}" alt="${captureImage.current ? '拍照' : '图片'}">`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '图片处理失败')
    }
  }

  function insertDrawing(dataUrl: string) {
    setDrawingOpen(false)
    editorRef.current?.insertBlock(`<img src="${dataUrl}" alt="手绘">`)
  }

  async function saveThen(action: (id: string) => Promise<void>) {
    const saved = await flush()
    if (!saved) { showToast('保存失败，请先处理保存问题'); return }
    if (!entry.id) { showToast('请先写一点内容'); return }
    try {
      await action(entry.id)
    } catch (error) {
      showToast(error instanceof Error ? error.message : '操作失败，请重试')
    }
  }

  function toggleFavorite() {
    void saveThen(async id => {
      await storage.favorite(id, !favorite)
      setDrawer(null)
      showToast(favorite ? '已取消收藏' : '已加入喜欢')
    })
  }

  function createFolder(name: string) {
    return storage.createFolder(name).then(safe => {
      setDialog(null)
      setCategory({ kind: 'folder', name: safe })
      showToast(`已创建分类「${safe}」`)
    })
  }

  function createMoveFolder(name: string) {
    return (async () => {
      await flush()
      const safe = await storage.createFolder(name)
      setDialog(null)
      if (!entry.id) return
      const moved = await storage.move(entry.id, safe)
      if (moved) {
        entry.id = moved.id
        entry.folder = moved.folder
        refresh(n => n + 1)
        setDrawer(null)
        showToast(`已移动到「${safe}」`)
      }
    })()
  }

  function moveTo(folder: string) {
    void saveThen(async id => {
      const moved = await storage.move(id, folder)
      if (!moved) throw new Error('移动失败')
      entry.id = moved.id
      entry.folder = moved.folder
      refresh(n => n + 1)
      setDrawer(null)
      showToast(`已移动到「${folder || '全部'}」`)
    })
  }

  function duplicate() {
    void saveThen(async id => {
      const copy = await storage.copy(id)
      if (!copy) throw new Error('复制失败')
      setDrawer(null)
      showToast(`已创建副本「${copy.title}」`)
    })
  }

  function mergeInto(target: WorkspaceNote) {
    void saveThen(async id => {
      const merged = await storage.merge(id, target.id)
      if (!merged) throw new Error('合并失败')
      entry.dirty = false
      entry.id = undefined
      entry.title = ''
      entry.content = ''
      setDrawer(null)
      showToast(`已合并到「${target.title}」`)
      window.history.back()
    })
  }

  function openHistory() {
    void saveThen(async id => {
      setDrawer('history')
      setVersionsLoading(true)
      try {
        setVersions(await storage.history(id))
      } finally {
        setVersionsLoading(false)
      }
    })
  }

  function restoreVersion(version: HistoryVersion) {
    setConfirm({
      title: '恢复历史版本',
      message: `将正文恢复为 ${new Date(version.savedAt).toLocaleString('zh-CN')} 的版本。当前内容会先保存为新的历史版本。`,
      label: '恢复',
      action: async () => {
        if (!entry.id) return
        const restored = await storage.restore(entry.id, version.id)
        if (!restored) { showToast('这个版本已经不可用'); return }
        entry.title = restored.title
        entry.content = restored.content
        entry.dirty = false
        bodyHistory.current = { values: [restored.content], index: 0 }
        setConfirm(null)
        setDrawer(null)
        setPreview(false)
        refresh(n => n + 1)
        showToast('已恢复历史版本')
      },
    })
  }

  function share() {
    void saveThen(async () => {
      const result = await shareNote(entry.title || '无标题', entry.content)
      setDrawer(null)
      showToast(result === 'shared' ? '已打开系统分享' : result === 'copied' ? '正文已复制到剪贴板' : result === 'cancelled' ? '已取消分享' : '分享失败')
    })
  }

  function exportAs(kind: 'png' | 'pdf' | 'md') {
    void saveThen(async () => {
      const name = entry.title || '无标题'
      const result = kind === 'png'
        ? await exportPng(name, entry.content)
        : kind === 'pdf'
          ? await exportPdf(name, entry.content)
          : await exportMarkdown(name, entry.content)
      setDrawer(null)
      const label = kind === 'md' ? 'Markdown' : kind.toUpperCase()
      showToast(result === 'downloaded' ? `已导出 ${label}` : result === 'cancelled' ? '已取消导出' : `已生成 ${label}，请选择保存位置`)
    })
  }

  function remove() {
    setConfirm({
      title: '删除文件',
      message: `「${entry.title || '无标题'}」会从工作区文件夹中删除，无法撤销。`,
      label: '删除',
      action: async () => {
        const id = entry.id
        if (id) {
          if (pending.current) await pending.current
          entry.dirty = false
          await storage.deleteNote(id)
        }
        entry.id = undefined
        entry.title = ''
        entry.content = ''
        setConfirm(null)
        setDrawer(null)
        showToast('已删除文件')
        window.history.back()
      },
    })
  }

  function startPress(event: ReactPointerEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('button,input')) return
    press.current = {
      timer: window.setTimeout(() => { press.current = null; setSidebarMenu(true) }, 480),
      x: event.clientX,
      y: event.clientY,
    }
  }

  function movePress(event: ReactPointerEvent<HTMLElement>) {
    const state = press.current
    if (!state) return
    if (Math.hypot(event.clientX - state.x, event.clientY - state.y) > 10) {
      window.clearTimeout(state.timer)
      press.current = null
    }
  }

  function endPress() {
    if (!press.current) return
    window.clearTimeout(press.current.timer)
    press.current = null
  }

  function reducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  }

  function pagerPages(): AppPage[] {
    return hasCards ? ['notes', 'features', 'photos'] : ['notes', 'photos']
  }

  function pagerPage(page: AppPage): AppPage {
    return page === 'features' || page === 'photos' ? page : 'notes'
  }

  function pageIndex(page: AppPage) {
    const index = pagerPages().indexOf(pagerPage(page))
    return index < 0 ? 0 : index
  }

  function paneWidth() {
    const width = pager.current?.getBoundingClientRect().width ?? 0
    const pages = pagerPages().length
    return width > 0 ? width / pages : Math.max(1, window.innerWidth)
  }

  function sidebarWidth() {
    const width = sidebarEl.current?.getBoundingClientRect().width ?? 0
    return width > 0 ? width : Math.max(1, Math.min(window.innerWidth * 0.84, 322))
  }

  function resetMotionStyles() {
    window.clearTimeout(settleTimer.current)
    for (const element of [pager.current, sidebarEl.current, backdropEl.current]) {
      if (!element) continue
      element.classList.remove('dragging')
      element.style.transition = ''
      element.style.transform = ''
      element.style.opacity = ''
      element.style.pointerEvents = ''
    }
  }

  function setTitleProgress(progress: number, animate: boolean) {
    const notes = notesTitleEl.current
    const features = featuresTitleEl.current
    const photos = photosTitleEl.current
    if (!notes || !photos) return
    const max = pagerPages().length - 1
    const value = Math.max(0, Math.min(max, progress))
    const transition = animate && !reducedMotion() ? 'opacity .26s ease' : 'none'
    notes.style.transition = transition
    photos.style.transition = transition
    if (features) features.style.transition = transition
    notes.style.opacity = String(1 - Math.min(1, value))
    if (features) {
      const featureOpacity = hasCards
        ? (value <= 1 ? value : Math.max(0, 2 - value))
        : 0
      features.style.opacity = String(featureOpacity)
    }
    photos.style.opacity = String(hasCards ? Math.max(0, value - 1) : value)
  }

  function clearTitleStyles() {
    for (const element of [notesTitleEl.current, featuresTitleEl.current, photosTitleEl.current]) {
      if (!element) continue
      element.style.transition = ''
      element.style.opacity = ''
    }
  }

  function settlePager(target: AppPage) {
    const element = pager.current
    window.clearTimeout(settleTimer.current)
    setPage(target)
    const index = pageIndex(target)
    setTitleProgress(index, true)
    if (!element) return
    const targetX = -index * paneWidth()
    element.classList.remove('dragging')
    element.style.transition = reducedMotion() ? 'none' : 'transform .34s cubic-bezier(.32,.72,0,1)'
    element.style.transform = `translate3d(${targetX}px, 0, 0)`
    settleTimer.current = window.setTimeout(() => {
      element.style.transition = ''
      element.style.transform = ''
      clearTitleStyles()
    }, reducedMotion() ? 0 : 360)
  }

  function settleSidebar(open: boolean) {
    const aside = sidebarEl.current
    const backdrop = backdropEl.current
    window.clearTimeout(settleTimer.current)
    setSidebar(open)
    if (!aside || !backdrop) return
    aside.classList.remove('dragging')
    backdrop.classList.remove('dragging')
    aside.style.transition = reducedMotion() ? 'none' : 'transform .3s cubic-bezier(.22,.7,.2,1)'
    backdrop.style.transition = reducedMotion() ? 'none' : 'opacity .3s ease'
    aside.style.transform = `translate3d(${open ? 0 : -sidebarWidth()}px, 0, 0)`
    backdrop.style.opacity = open ? '1' : '0'
    settleTimer.current = window.setTimeout(() => {
      aside.style.transition = ''
      aside.style.transform = ''
      aside.style.pointerEvents = ''
      backdrop.style.transition = ''
      backdrop.style.opacity = ''
      backdrop.style.pointerEvents = ''
    }, reducedMotion() ? 0 : 330)
  }

  function applySwipe(gesture: SwipeGesture) {
    if (gesture.mode === 'page-edge') {
      const element = pager.current
      if (!element) return
      const overshoot = Math.min(56, Math.max(0, -gesture.dx) * 0.3)
      element.style.transform = `translate3d(${-gesture.width - overshoot}px, 0, 0)`
      return
    }
    if (gesture.mode === 'page-forward' || gesture.mode === 'page-back') {
      const element = pager.current
      if (!element) return
      const base = -pageIndex(gesture.page) * gesture.width
      const limit = -(pagerPages().length - 1) * gesture.width
      const x = Math.max(limit, Math.min(0, base + gesture.dx))
      element.style.transform = `translate3d(${x}px, 0, 0)`
      setTitleProgress(-x / gesture.width, false)
      return
    }
    if (gesture.mode !== 'sidebar-open' && gesture.mode !== 'sidebar-close') return
    const aside = sidebarEl.current
    const backdrop = backdropEl.current
    if (!aside || !backdrop) return
    const width = sidebarWidth()
    const base = gesture.mode === 'sidebar-open' ? -width : 0
    const x = Math.max(-width, Math.min(0, base + gesture.dx))
    const progress = 1 + x / width
    aside.style.transform = `translate3d(${x}px, 0, 0)`
    aside.style.pointerEvents = progress > 0.02 ? 'auto' : 'none'
    backdrop.style.opacity = String(progress)
    backdrop.style.pointerEvents = progress > 0.02 ? 'auto' : 'none'
  }

  function beginSwipe(event: ReactPointerEvent<HTMLElement>, source: 'main' | 'drawer') {
    if (event.isPrimary === false) return
    if (opened || settingsOpen) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
    if (source === 'main' && sidebar) return
    resetMotionStyles()
    swipe.current = {
      mode: 'pending', source,
      startX: event.clientX, startY: event.clientY, startT: performance.now(),
      width: source === 'drawer' ? sidebarWidth() : paneWidth(),
      dx: 0, vx: 0, page,
    }
    const move = (native: PointerEvent) => {
      const gesture = swipe.current
      if (!gesture) return
      const dx = native.clientX - gesture.startX
      const dy = native.clientY - gesture.startY
      if (gesture.mode === 'pending') {
        if (Math.abs(dx) < 10) return
        if (Math.abs(dx) <= Math.abs(dy) * 1.1) {
          if (Math.abs(dy) > 10) swipe.current = null
          return
        }
        if (gesture.source === 'drawer') gesture.mode = dx < 0 ? 'sidebar-close' : 'none'
        else {
          const index = pageIndex(gesture.page)
          const last = pagerPages().length - 1
          if (dx < 0) gesture.mode = index < last ? 'page-forward' : 'page-edge'
          else gesture.mode = index > 0 ? 'page-back' : 'sidebar-open'
        }
        if (gesture.mode === 'none') {
          swipe.current = null
          return
        }
        suppressClick.current = performance.now() + 360
        if (gesture.mode === 'page-forward' || gesture.mode === 'page-back' || gesture.mode === 'page-edge') pager.current?.classList.add('dragging')
        else {
          sidebarEl.current?.classList.add('dragging')
          backdropEl.current?.classList.add('dragging')
        }
      }
      gesture.dx = dx
      gesture.vx = dx / Math.max(1, performance.now() - gesture.startT)
      applySwipe(gesture)
    }
    const settle = (gesture: SwipeGesture) => {
      const order = pagerPages()
      const index = pageIndex(gesture.page)
      if (gesture.mode === 'page-forward') {
        const commit = gesture.dx < -gesture.width * 0.22 || gesture.vx < -0.35
        settlePager(commit ? order[Math.min(order.length - 1, index + 1)] : gesture.page)
      } else if (gesture.mode === 'page-back') {
        const commit = gesture.dx > gesture.width * 0.22 || gesture.vx > 0.35
        settlePager(commit ? order[Math.max(0, index - 1)] : gesture.page)
      } else if (gesture.mode === 'page-edge') {
        settlePager(order[order.length - 1])
      } else if (gesture.mode === 'sidebar-open') {
        const width = sidebarWidth()
        const x = Math.max(-width, Math.min(0, -width + gesture.dx))
        const progress = 1 + x / width
        settleSidebar(progress > 0.28 || gesture.vx > 0.35)
      } else if (gesture.mode === 'sidebar-close') {
        const width = sidebarWidth()
        const x = Math.max(-width, Math.min(0, gesture.dx))
        const progress = 1 + x / width
        settleSidebar(!(progress < 0.72 || gesture.vx < -0.35))
      }
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      const gesture = swipe.current
      swipe.current = null
      if (!gesture || gesture.mode === 'pending' || gesture.mode === 'none') {
        pager.current?.classList.remove('dragging')
        sidebarEl.current?.classList.remove('dragging')
        backdropEl.current?.classList.remove('dragging')
        return
      }
      settle(gesture)
    }
    const cancel = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      const gesture = swipe.current
      swipe.current = null
      if (!gesture || gesture.mode === 'pending' || gesture.mode === 'none') {
        resetMotionStyles()
        return
      }
      if (gesture.mode === 'page-forward' || gesture.mode === 'page-back') settlePager(gesture.page)
      else if (gesture.mode === 'page-edge') settlePager(pagerPages()[pagerPages().length - 1])
      else settleSidebar(gesture.mode === 'sidebar-close')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
  }

  function chooseCategory(next: Category) {
    setCategory(next)
    setPage('notes')
    setSidebar(false)
    setQuery('')
  }

  const dialogTitle = dialog === 'folder' ? '新建分类' : dialog === 'move-folder' ? '新建分类并移动' : '新建工作区'

  backHandler.current = () => {
    if (confirm) { setConfirm(null); return true }
    if (dialog) { setDialog(null); return true }
    if (workspaceSheet) { setWorkspaceSheet(false); return true }
    if (sidebarMenu) { setSidebarMenu(false); return true }
    if (drawer) { setDrawer(null); return true }
    if (drawingOpen) { setDrawingOpen(false); return true }
    if (imageMenu) { setImageMenu(false); return true }
    if (opened) {
      if (closing.current) return true
      if (dockPanel) { autoTextPanel.current = false; setDockPanel(null); return true }
      window.history.back()
      return true
    }
    if (settingsOpen) {
      if (settingsSearchOpen) {
        setSettingsSearchOpen(false)
        setSettingsQuery('')
        return true
      }
      if (settingsClosing.current) return true
      settingsBack()
      return true
    }
    if (sidebar) { settleSidebar(false); return true }
    if (page === 'photos' || page === 'features' || page === 'tasks') { settlePager('notes'); return true }
    return false
  }

  useEffect(() => {
    const handler = () => backHandler.current()
    window.__leafBack = handler
    return () => {
      if (window.__leafBack === handler) delete window.__leafBack
    }
  }, [])

  return <>
    <button ref={backdropEl} className={`sidebar-backdrop${sidebar ? ' open' : ''}`} aria-label="关闭侧边栏" tabIndex={sidebar ? 0 : -1}
      onPointerDown={event => beginSwipe(event, 'drawer')}
      onClickCapture={event => {
        if (performance.now() < suppressClick.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onClick={() => setSidebar(false)} />
    <aside className={`sidebar${sidebar ? ' open' : ''}`} aria-label="侧边栏" aria-hidden={!sidebar || undefined}
      ref={element => {
        sidebarEl.current = element
        if (element) element.toggleAttribute('inert', !sidebar)
      }}
      onPointerDown={event => beginSwipe(event, 'drawer')}
      onClickCapture={event => {
        if (performance.now() < suppressClick.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}>
      <nav className="sidebar-nav" onPointerDown={startPress} onPointerMove={movePress} onPointerUp={endPress}
        onPointerCancel={endPress} onPointerLeave={endPress}
        onContextMenu={event => {
          if ((event.target as HTMLElement).closest('button')) return
          event.preventDefault()
          setSidebarMenu(true)
        }}>
        <button className={`category-row${sameCategory(category, { kind: 'all' }) && page === 'notes' ? ' active' : ''}`}
          onClick={() => chooseCategory({ kind: 'all' })}>
          <AllNotesIcon size={20} /><span>全部</span><small>{notes.length}</small>
        </button>
        <button className={`category-row${sameCategory(category, { kind: 'favorites' }) && page === 'notes' ? ' active' : ''}`}
          onClick={() => chooseCategory({ kind: 'favorites' })}>
          <HeartIcon size={20} /><span>喜欢</span><small>{notes.filter(note => note.favorite).length}</small>
        </button>
        {folders.length > 0 && <div className="sidebar-divider" />}
        {folders.map(folder => <button key={folder}
          className={`category-row${category.kind === 'folder' && category.name === folder && page === 'notes' ? ' active' : ''}`}
          onClick={() => chooseCategory({ kind: 'folder', name: folder })}>
          <FolderIcon size={20} /><span>{folder}</span><small>{notes.filter(note => note.folder === folder).length}</small>
        </button>)}
        <div className="sidebar-blank" aria-hidden="true">
          <span>长按空白处新建</span>
        </div>
      </nav>
      <DomSlot name="sidebar-extra" className="ui-slot-sidebar" />
      <div className="sidebar-bottom">
        <button className="workspace-card" onClick={() => setWorkspaceSheet(true)} aria-label="工作区信息">
          <span className="workspace-badge"><WorkspaceIcon size={20} /></span>
          <span className="workspace-copy">
            <strong>{workspace.name}</strong>
            <small>{notes.length} 个文件 · {folders.length} 个分类</small>
          </span>
        </button>
        <button className="icon-button" aria-label="设置" onClick={openSettings}><SettingsIcon size={20} /></button>
      </div>
    </aside>

    <section className="notes-home pager-home" aria-label="笔记首页" aria-hidden={opened || settingsOpen || undefined}
      ref={element => { if (element) element.toggleAttribute('inert', opened || settingsOpen) }}
      onPointerDown={event => beginSwipe(event, 'main')}
      onClickCapture={event => {
        if (performance.now() < suppressClick.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onContextMenu={event => {
        if ((event.target as HTMLElement).closest('input,textarea')) return
        event.preventDefault()
      }}>
      <>
        <header className="home-heading">
          <button className="icon-button menu-button" aria-label="打开侧边栏" aria-expanded={sidebar} onClick={() => setSidebar(true)}><MenuIcon /></button>
          <h1 className={`category-name title-stack${page === 'photos' ? ' show-photos' : page === 'features' ? ' show-features' : ''}`}
            aria-label={page === 'photos' ? '图片' : page === 'features' ? '功能' : page === 'tasks' ? '待办' : categoryLabel(category)}>
            <span ref={notesTitleEl} className="title-layer title-notes" aria-hidden="true">{page === 'tasks' ? '待办' : categoryLabel(category)}</span>
            <span ref={featuresTitleEl} className="title-layer title-features" aria-hidden="true">功能</span>
            <span ref={photosTitleEl} className="title-layer title-photos" aria-hidden="true">图片</span>
          </h1>
          <span className="home-heading-side" aria-hidden="true" />
        </header>

        <DomSlot name="home-top" className="ui-slot-home-top" />
        <div className="pager-viewport">
          <div className={`pager${hasCards ? ' three-pages' : ''}${page === 'photos' ? ' show-photos' : page === 'features' ? ' show-features' : ''}`} ref={pager}>
            <div className="pager-pane" aria-hidden={page === 'photos' || page === 'features' || undefined}
              ref={element => { if (element) element.toggleAttribute('inert', page === 'photos' || page === 'features') }}>
            {page === 'tasks' ? <Tasks /> : <>
              <label className="search-field"><SearchIcon size={20} /><input id="note-search" type="search" aria-label="搜索笔记" value={query}
                onInput={e => setQuery(e.currentTarget.value)} placeholder="搜索标题或正文" />
                {query && <button type="button" className="search-clear" aria-label="清除搜索" onClick={() => {
                  setQuery('')
                  document.getElementById('note-search')?.focus()
                }}><CloseIcon size={14} /></button>}
              </label>
              {!notes.length && <p className="home-empty">还没有笔记，点右下角记下第一件事。</p>}
              {!!notes.length && !matches.length && <p className="home-empty" role="status">{term ? '没有匹配的笔记' : category.kind === 'favorites' ? '还没有收藏的笔记。' : category.kind === 'folder' ? '这个分类还没有笔记。' : '这里还没有笔记。'}</p>}
              <ul className="note-grid">{matches.map(note => <li key={note.id}>
                <button ref={element => { if (element) cards.current.set(note.id, element); else cards.current.delete(note.id) }}
                  className="note-item bg-card rounded-theme" onClick={e => open(e.currentTarget, note)}>
                  <span className="note-item-top">
                    <strong>{note.title.trim() || '无标题'}</strong>
                    {note.favorite && <HeartIcon size={16} filled className="note-favorite" />}
                  </span>
                  <span className="note-summary">{plainText(note.content)}</span>
                  <span className="note-meta">
                    {note.folder && <span className="note-folder"><FolderIcon size={14} />{note.folder}</span>}
                    <time className="text-muted-foreground" dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleDateString('zh-CN')}</time>
                  </span>
                </button>
              </li>)}</ul>
            </>}
          </div>

          {hasCards && <div className="pager-pane feature-pane" aria-hidden={page !== 'features' || undefined}
            ref={element => { if (element) element.toggleAttribute('inert', page !== 'features') }}>
            <Slot name="plugin-cards" />
            <DomSlot name="plugin-cards" className="ui-slot-plugin-cards" />
          </div>}

          <div className="pager-pane" aria-hidden={page !== 'photos' || undefined}
            ref={element => { if (element) element.toggleAttribute('inert', page !== 'photos') }}>
            <p className="home-empty" role="status">图片功能尚未接入媒体来源。</p>
          </div>
          </div>
        </div>

        <nav className="bottom-nav" aria-label="主导航">
          <button aria-label="笔记" aria-current={page === 'notes' || page === 'tasks' ? 'page' : undefined}
            onClick={() => settlePager('notes')}><NotesTabIcon size={23} /></button>
          {hasCards && <button aria-label="功能" aria-current={page === 'features' ? 'page' : undefined}
            onClick={() => settlePager('features')}><PluginIcon size={23} /></button>}
          <button aria-label="图片" aria-current={page === 'photos' ? 'page' : undefined}
            onClick={() => settlePager('photos')}><PhotosTabIcon size={23} /></button>
        </nav>
        {(page === 'notes' || page === 'tasks') && <button ref={add} className="add-note" aria-label={page === 'tasks' ? '添加待办' : '添加笔记'} onClick={e => {
          if (page === 'tasks') { document.querySelector<HTMLInputElement>('[aria-label="新待办"]')?.focus(); return }
          setQuery('')
          open(e.currentTarget)
        }}><PlusIcon size={24} /></button>}
      </>
    </section>

    {settingsOpen && <section ref={settingsPage} className="settings-page" aria-label="设置">
      <header className={`home-heading${settingsSearchOpen ? ' search-open' : ''}`}>
        {settingsView !== 'menu'
          ? <button className="icon-button menu-button" aria-label="返回设置" onClick={settingsBack}><ChevronLeftIcon /></button>
          : <button className="icon-button menu-button" aria-label="返回" onClick={() => void closeSettings()}><ChevronLeftIcon /></button>}
        <h1 key={settingsTitle} className="category-name settings-title">{settingsTitle}</h1>
        <span className="home-heading-side" aria-hidden="true" />
        <div className={`settings-search-morph${settingsSearchOpen ? ' open' : ''}`} role="search">
          <span className="settings-search-icon" aria-hidden="true"><SearchIcon size={20} /></span>
          <input ref={settingsSearchInput} id="settings-search" type="search" aria-label="搜索设置项"
            value={settingsQuery} disabled={!settingsSearchOpen}
            tabIndex={settingsSearchOpen ? 0 : -1}
            placeholder="搜索插件或设置项"
            onInput={event => setSettingsQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                setSettingsSearchOpen(false)
                setSettingsQuery('')
              }
            }} />
          <button type="button" className="settings-search-close" aria-label="关闭搜索"
            tabIndex={settingsSearchOpen ? 0 : -1}
            onClick={() => { setSettingsSearchOpen(false); setSettingsQuery('') }}>
            <CloseIcon size={15} />
          </button>
          {!settingsSearchOpen && <button type="button" className="settings-search-trigger" aria-label="搜索设置"
            onClick={() => setSettingsSearchOpen(true)} />}
        </div>
      </header>
      <DomSlot name="settings-top" className="ui-slot-settings" />
      <div className="settings-body" ref={settingsBody}>
        <PluginsPanel view={settingsView}
          onView={view => { pendingSwap.current = 'push'; setSettingsView(view); setSettingsQuery('') }}
          onToast={showToast} query={settingsQuery} />
      </div>
    </section>}

    {opened && <section ref={panel} tabIndex={-1} className={`editor-page${!preview && keyboard && !drawingOpen ? ' dock-open' : ''}`} role="dialog" aria-modal="true" aria-label="编辑笔记"
      onKeyDown={e => { if (e.key === 'Escape' && !drawer && !dialog && !confirm) window.history.back() }}>
      <header className="editor-toolbar">
        <button aria-label="返回笔记列表" onClick={() => window.history.back()}><ChevronLeftIcon size={24} /></button>
        <span className="editor-status" role="status">{status}</span>
        <div className="toolbar-actions">
          {writing && !preview ? <div className="history-tools" ref={historyTools} onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) setWriting(false)
          }}>
            {(['undo', 'redo'] as const).map(command => <button key={command}
              aria-label={command === 'undo' ? '撤回上一步' : '重做上一步'}
              disabled={command === 'undo' ? bodyHistory.current.index === 0 : bodyHistory.current.index >= bodyHistory.current.values.length - 1}
              onMouseDown={e => e.preventDefault()}
              onClick={() => {
                if (closing.current) return
                const history = bodyHistory.current
                history.index += command === 'undo' ? -1 : 1
                const value = history.values[history.index]
                input('content', value)
                editorRef.current?.focus()
              }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={command === 'undo' ? 'M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12' : 'm15 4 5 5-5 5m5-5H10a6 6 0 0 0 0 12'} /></svg>
            </button>)}
          </div> : <button className={`md-button${preview ? ' active' : ''}`} aria-label={preview ? '退出预览' : '预览'}
            aria-pressed={preview} onClick={togglePreview}>{preview ? '编辑' : '预览'}</button>}
          <button className="more-button" aria-label="更多操作" onClick={() => { setToast(''); setDrawer('main') }}><MoreIcon size={24} /></button>
        </div>
      </header>
      <div className="editor-body">
        <input className="editor-title" aria-label="标题（文件名）" name="title" placeholder="标题（文件名）" value={entry.title}
          onInput={e => input('title', e.currentTarget.value)} readOnly={preview} />
        {!preview && <RichEditor ref={editorRef} value={entry.content}
          onChange={value => input('content', value)}
          onSelectionChange={selectText}
          onFocus={() => setWriting(true)}
          onBlur={() => setWriting(false)}
          placeholder="随手记下此刻的想法…" ariaLabel="正文" />}
        {preview && <section className="markdown-preview" aria-label="Markdown 预览">
          <MarkdownView content={entry.content} editable onTaskChange={next => input('content', next)} />
        </section>}
        {entry.dirty && !pending.current && <button onClick={() => void flush()}>重试保存</button>}
      </div>

      <EditorDock visible={!preview && keyboard && !drawingOpen} panel={dockPanel} imageMenu={imageMenu} voiceBusy={recording}
        onPanel={panel => { autoTextPanel.current = false; setDockPanel(panel) }} onVoice={() => void toggleVoice()} onImage={() => setImageMenu(true)}
        onDraw={() => { setDockPanel(null); setDrawingOpen(true) }} onTodo={insertTodo}
        onFormat={formatText} onColor={colorText} onHighlight={highlightText} onAlign={alignText} />

      <input ref={imageInput} type="file" accept="image/*" hidden
        onChange={e => { void insertImageFile(e.currentTarget.files?.[0]) }} />

      <BottomSheet open={imageMenu} title="插入图片" onClose={() => setImageMenu(false)}>
        <div className="sheet-grid">
          <SheetItem icon={<ImageIcon />} label="拍照" description="打开相机拍一张" onClick={() => chooseImage(true)} />
          <SheetItem icon={<PhotosTabIcon />} label="从相册选择" description="选一张已有的图片" onClick={() => chooseImage(false)} />
        </div>
      </BottomSheet>

      <DrawingPad open={drawingOpen} onClose={() => setDrawingOpen(false)} onInsert={insertDrawing} />

      <BottomSheet open={drawer !== null} title={drawer === 'main' ? '笔记操作' : drawer === 'export' ? '导出' : drawer === 'move' ? '移动到分类' : drawer === 'merge' ? '合并到…' : '历史版本'}
        onClose={() => setDrawer(null)}>
        {drawer && drawer !== 'main' && <button className="sheet-back" onClick={() => setDrawer('main')}><ChevronLeftIcon size={16} />返回</button>}
        {drawer === 'main' && <>
          <div className="sheet-grid">
            <SheetItem icon={preview ? <PencilIcon /> : <EyeIcon />} label={preview ? '编辑' : '预览'} onClick={() => { togglePreview(); setDrawer(null) }} />
            <SheetItem icon={<HeartIcon filled={favorite} />} label={favorite ? '取消收藏' : '收藏'} onClick={toggleFavorite} />
            <SheetItem icon={<MoveIcon />} label="移动" onClick={() => setDrawer('move')} />
            <SheetItem icon={<CopyIcon />} label="复制" onClick={duplicate} />
            <SheetItem icon={<MergeIcon />} label="合并" description="合并到其他笔记" onClick={() => setDrawer('merge')} />
            <SheetItem icon={<HistoryIcon />} label="历史版本" onClick={openHistory} />
            <SheetItem icon={<ShareIcon />} label="分享" onClick={share} />
            <SheetItem icon={<DownloadIcon />} label="导出" description="图片、PDF 或 Markdown" onClick={() => setDrawer('export')} />
          </div>
          <div className="sheet-danger">
            <SheetItem icon={<TrashIcon />} label="删除文件" danger onClick={remove} />
          </div>
        </>}
        {drawer === 'export' && <div className="sheet-grid">
          <SheetItem icon={<ImageIcon />} label="图片" description="PNG 长图" onClick={() => exportAs('png')} />
          <SheetItem icon={<FileTextIcon />} label="PDF" description="A4 分页" onClick={() => exportAs('pdf')} />
          <SheetItem icon={<FileTextIcon />} label="Markdown" description=".md 源文件" onClick={() => exportAs('md')} />
        </div>}
        {drawer === 'move' && <div className="sheet-list">
          <SheetItem icon={<AllNotesIcon />} label="全部（根目录）" onClick={() => moveTo('')} />
          {folders.map(folder => <SheetItem key={folder} icon={<FolderIcon />} label={folder}
            description={folder === entry.folder ? '当前分类' : undefined} onClick={() => moveTo(folder)} />)}
          <SheetItem icon={<FolderPlusIcon />} label="新建分类…" onClick={() => { setDialog('move-folder') }} />
        </div>}
        {drawer === 'merge' && <div className="sheet-list">
          {notes.filter(note => note.id !== entry.id).map(note => <button key={note.id} className="merge-target" onClick={() => mergeInto(note)}>
            <FileTextIcon size={20} /><span><strong>{note.title || '无标题'}</strong><small>{note.folder || '全部'}</small></span>
          </button>)}
          {notes.filter(note => note.id !== entry.id).length === 0 && <p className="sheet-empty">还没有其他笔记可以合并。</p>}
        </div>}
        {drawer === 'history' && (versionsLoading ? <p className="sheet-empty">正在读取历史版本…</p> : versions.length === 0
          ? <p className="sheet-empty">还没有历史版本。每次修改正文后，旧版本会保存在这里。</p>
          : <div className="sheet-list">{versions.map(version => <button key={version.id} className="history-item" onClick={() => restoreVersion(version)}>
            <HistoryIcon size={20} /><span><strong>{new Date(version.savedAt).toLocaleString('zh-CN')}</strong><small>{plainText(version.content).slice(0, 80) || '空白版本'}</small></span>
          </button>)}</div>)}
      </BottomSheet>
    </section>}

    <NameDialog open={dialog !== null} title={dialogTitle}
      placeholder={dialog === 'workspace' ? '工作区名称' : '分类名称'}
      confirmLabel={dialog === 'workspace' ? '创建工作区' : '创建'}
      onCancel={() => setDialog(null)}
      onConfirm={async name => {
        if (dialog === 'folder') await createFolder(name)
        else if (dialog === 'move-folder') await createMoveFolder(name)
        else if (dialog === 'workspace') {
          if (!workspaceMode) throw new Error('请选择存储方式')
          await workspace.host.create(name, { storage: workspaceMode })
          globalThis.location.reload()
        }
      }} />
    <ConfirmDialog open={confirm !== null} title={confirm?.title ?? ''} message={confirm?.message ?? ''}
      confirmLabel={confirm?.label} danger={confirm?.label === '删除'}
      onCancel={() => setConfirm(null)}
      onConfirm={async () => { await confirm?.action() }} />

    <BottomSheet open={sidebarMenu} title="新建" onClose={() => setSidebarMenu(false)}>
      <div className="sheet-grid">
        <SheetItem icon={<FolderPlusIcon />} label="新建分类" description="在侧边栏创建文件夹" onClick={() => {
          setSidebarMenu(false)
          setDialog('folder')
        }} />
        <SheetItem icon={<FilePlusIcon />} label="新建笔记" description="在当前分类中创建 .md 文件" onClick={() => {
          setSidebarMenu(false)
          setSidebar(false)
          setPage('notes')
          open(add.current)
        }} />
      </div>
    </BottomSheet>

    <BottomSheet open={workspaceSheet} title="工作区" onClose={() => setWorkspaceSheet(false)}>
      <div className="workspace-sheet-current">
        <WorkspaceIcon size={20} />
        <span><strong>{workspace.name}</strong><small>{notes.length} 个文件 · {folders.length} 个分类</small></span>
        <CheckIcon size={20} className="workspace-sheet-check" />
      </div>
      <div className="sheet-list">
        {workspaceProviders.map(provider => <SheetItem key={provider.id}
          icon={provider.id === 'folder' ? <FolderPlusIcon /> : <WorkspaceIcon />}
          label={`新建${provider.label}工作区`}
          description={provider.available() ? provider.description : '当前环境无法使用这种存储方式。'}
          disabled={!provider.available()}
          onClick={() => {
            setWorkspaceSheet(false)
            setWorkspaceMode(provider.id)
            setDialog('workspace')
          }} />)}
        {workspace.host.records().filter(record => record.id !== workspace.id).map(record => <button key={record.id} className="merge-target" onClick={() => {
          void (async () => {
            const allowed = await workspace.host.authorize(record)
            if (!allowed) { showToast('没有获得该文件夹的访问权限'); return }
            workspace.host.setCurrent(record)
            globalThis.location.reload()
          })()
        }}>
          <FolderIcon size={20} /><span><strong>{record.name}</strong><small>打开这个工作区</small></span>
        </button>)}
      </div>
    </BottomSheet>

    <Toast message={toast} />
  </>
}
