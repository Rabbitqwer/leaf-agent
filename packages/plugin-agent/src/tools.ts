import type {
  AgentConfirmation,
  AgentNote,
  AgentScreenService,
  AgentStorageService,
} from './types.js'

export interface ScreenNode {
  readonly id: string
  readonly label: string
  readonly package: string
  readonly bounds: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
  readonly clickable: boolean
  readonly source?: 'tree' | 'ocr'
}

export interface ScreenCacheEntry {
  readonly at: number
  readonly nodes: readonly ScreenNode[]
  readonly raw?: string
}

export interface ToolContext {
  readonly storage: () => AgentStorageService | undefined
  readonly screen: () => AgentScreenService | undefined
  readonly confirm: (request: AgentConfirmation) => Promise<boolean>
  readonly confirmWrites: boolean
  readonly signal?: AbortSignal
  readonly screenCache: Map<string, ScreenCacheEntry>
  readonly virtualCache: Map<number, readonly ScreenNode[]>
}

export interface ToolOutcome {
  readonly ok: boolean
  readonly title: string
  readonly summary: string
  readonly data: unknown
}

const CONTENT_LIMIT = 12_000
const OBSERVATION_LIMIT = 16_000
const SCREEN_CACHE_TTL = 10 * 60_000

function ok(title: string, summary: string, data: unknown): ToolOutcome {
  return { ok: true, title, summary, data }
}

function fail(title: string, message: string): ToolOutcome {
  return { ok: false, title, summary: message, data: { ok: false, error: message } }
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message.slice(0, 300)
  return String(error).slice(0, 300)
}

function abortIfNeeded(signal: AbortSignal | undefined) {
  signal?.throwIfAborted()
}

function readObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function readText(args: Record<string, unknown>, key: string, max: number): string | undefined {
  const value = args[key]
  if (typeof value !== 'string') return undefined
  return value.trim().slice(0, max)
}

function readNumber(args: Record<string, unknown>, key: string, min: number, max: number): number | undefined {
  const value = typeof args[key] === 'string' ? Number(args[key]) : args[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function cut(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function preview(value: string): string {
  return cut(value.replace(/\s+/g, ' ').trim(), 180) || '（空）'
}

function noteSummary(note: AgentNote) {
  return {
    id: note.id,
    title: note.title,
    ...(note.folder ? { folder: note.folder } : {}),
    ...(note.updatedAt ? { updatedAt: note.updatedAt } : {}),
  }
}

function snippet(content: string, query: string): string {
  const index = content.toLowerCase().indexOf(query.toLowerCase())
  if (index < 0) return cut(content.replace(/\s+/g, ' ').trim(), 120)
  const start = Math.max(0, index - 36)
  const end = Math.min(content.length, index + query.length + 72)
  return `${start > 0 ? '…' : ''}${content.slice(start, end).replace(/\s+/g, ' ').trim()}${end < content.length ? '…' : ''}`
}

function requireStorage(ctx: ToolContext): AgentStorageService {
  const storage = ctx.storage()
  if (!storage) throw new Error('笔记存储服务尚未加载，无法操作笔记')
  return storage
}

function requireScreen(ctx: ToolContext): AgentScreenService {
  const screen = ctx.screen()
  if (!screen) throw new Error('屏幕服务尚未加载，请先在插件管理中启用「屏幕控制」')
  return screen
}

function requireVirtual(ctx: ToolContext) {
  const screen = requireScreen(ctx)
  if (!screen.virtual) throw new Error('当前屏幕服务不支持虚拟屏，请更新 App 后重试')
  return screen.virtual
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function confirmAction(ctx: ToolContext, request: AgentConfirmation): Promise<boolean> {
  abortIfNeeded(ctx.signal)
  const allowed = await ctx.confirm(request)
  abortIfNeeded(ctx.signal)
  return allowed
}

export async function executeTool(tool: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const args = readObject(rawArgs) ?? {}
  abortIfNeeded(ctx.signal)

  try {
    switch (tool) {
      case 'notes.list':
        return await listNotes(args, ctx)
      case 'notes.search':
        return await searchNotes(args, ctx)
      case 'notes.read':
        return await readNote(args, ctx)
      case 'notes.create':
        return await createNote(args, ctx)
      case 'notes.update':
        return await updateNote(args, ctx)
      case 'notes.delete':
        return await deleteNote(args, ctx)
      case 'notes.folders':
        return await listFolders(ctx)
      case 'notes.createFolder':
        return await createFolder(args, ctx)
      case 'screen.snapshot':
        return await snapshotScreen(ctx)
      case 'screen.tap':
        return await tapScreen(args, ctx)
      case 'screen.virtualStart':
        return await startVirtual(args, ctx)
      case 'screen.virtualStop':
        return await stopVirtual(ctx)
      case 'screen.virtualStatus':
        return await virtualStatus(ctx)
      case 'screen.virtualApps':
        return await virtualApps(args, ctx)
      case 'screen.virtualLaunch':
        return await launchVirtual(args, ctx)
      case 'screen.virtualHierarchy':
        return await virtualHierarchy(ctx)
      case 'screen.virtualTap':
        return await tapVirtual(args, ctx)
      case 'screen.virtualSwipe':
        return await swipeVirtual(args, ctx)
      case 'screen.virtualKey':
        return await keyVirtual(args, ctx)
      default:
        return fail('未知工具', `不支持的工具「${cut(tool, 80)}」。可用工具：notes.list、notes.search、notes.read、notes.create、notes.update、notes.delete、notes.folders、notes.createFolder、screen.snapshot、screen.tap、screen.virtualStart、screen.virtualStop、screen.virtualStatus、screen.virtualApps、screen.virtualLaunch、screen.virtualHierarchy、screen.virtualTap、screen.virtualSwipe、screen.virtualKey`)
    }
  } catch (error) {
    abortIfNeeded(ctx.signal)
    return fail('工具执行失败', errorText(error))
  }
}

async function listNotes(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const limit = readNumber(args, 'limit', 1, 50) ?? 20
  const notes = await storage.getNotes()
  const sorted = [...notes].sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  const rows = sorted.slice(0, limit).map(noteSummary)
  return ok(
    `查看最近 ${rows.length} 条笔记`,
    `共有 ${notes.length} 条笔记，返回最近 ${rows.length} 条`,
    { ok: true, total: notes.length, count: rows.length, notes: rows },
  )
}

async function searchNotes(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const query = readText(args, 'query', 100)
  if (!query) return fail('搜索笔记', 'query 不能为空')
  const limit = readNumber(args, 'limit', 1, 30) ?? 10
  const needle = query.toLowerCase()
  const notes = await storage.getNotes()
  const matches = notes
    .map(note => {
      const titleHit = note.title.toLowerCase().includes(needle)
      const contentHit = note.content.toLowerCase().includes(needle)
      if (!titleHit && !contentHit) return undefined
      return {
        ...noteSummary(note),
        snippet: contentHit ? snippet(note.content, query) : cut(note.title, 120),
        titleHit,
      }
    })
    .filter((note): note is NonNullable<typeof note> => Boolean(note))
    .sort((a, b) => Number(b.titleHit) - Number(a.titleHit))
  const rows = matches.slice(0, limit).map(({ titleHit: _titleHit, ...note }) => note)
  return ok(
    `搜索「${query}」`,
    matches.length ? `找到 ${matches.length} 条，返回 ${rows.length} 条` : `没有找到包含「${query}」的笔记`,
    { ok: true, query, total: matches.length, count: rows.length, notes: rows },
  )
}

async function readNote(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const id = readText(args, 'id', 200)
  if (!id) return fail('读取笔记', 'id 不能为空')
  const note = await findNote(storage, id)
  if (!note) return fail('读取笔记', `找不到 id 为「${id}」的笔记，可能已被删除或标题已改变`)
  const truncated = note.content.length > CONTENT_LIMIT
  return ok(
    `读取「${note.title}」`,
    `已读取 ${note.content.length} 字${truncated ? `，为控制上下文只发送前 ${CONTENT_LIMIT} 字` : ''}`,
    {
      ok: true,
      note: {
        ...noteSummary(note),
        content: truncated ? note.content.slice(0, CONTENT_LIMIT) : note.content,
        length: note.content.length,
        truncated,
      },
    },
  )
}

/**
 * Tool arguments come from a model, so an id is never trusted as a path.
 * Only ids that the storage itself currently lists are actionable; this
 * also prevents ids such as ".leaf/index.json" from reaching metadata files.
 */
async function findNote(storage: AgentStorageService, id: string): Promise<AgentNote | undefined> {
  const notes = await storage.getNotes()
  return notes.find(note => note.id === id)
}

async function createNote(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const content = readText(args, 'content', 200_000) ?? ''
  const explicitTitle = readText(args, 'title', 120)
  const title = explicitTitle || firstLineTitle(content)
  if (!title && !content) return fail('新建笔记', '标题和正文不能同时为空')
  const folder = readText(args, 'folder', 80)
  if (folder && typeof storage.folders === 'function' && !storage.folders().includes(folder)) {
    const available = storage.folders()
    return fail('新建笔记', `分类「${folder}」不存在。可用分类：${available.length ? available.join('、') : '无'}`)
  }
  const note = await storage.createNote({ title: title || '无标题', content }, folder || undefined)
  return ok(`新建「${note.title}」`, `已新建笔记${note.folder ? `，分类「${note.folder}」` : ''}`, {
    ok: true,
    note: noteSummary(note),
  })
}

function firstLineTitle(content: string): string {
  const line = content.split(/\r?\n/).map(value => value.replace(/^#+\s*/, '').trim()).find(Boolean)
  return line ? cut(line, 60) : ''
}

async function updateNote(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const id = readText(args, 'id', 200)
  if (!id) return fail('修改笔记', 'id 不能为空')
  const title = readText(args, 'title', 120)
  const content = readText(args, 'content', 200_000)
  if (title === undefined && content === undefined) return fail('修改笔记', '至少提供 title 或 content')
  if (title === '') return fail('修改笔记', '标题不能为空')
  const current = await findNote(storage, id)
  if (!current) return fail('修改笔记', `找不到 id 为「${id}」的笔记`)
  const nextTitle = title ?? current.title
  const nextContent = content ?? current.content
  if (nextTitle === current.title && nextContent === current.content) {
    return ok('无需修改', `「${current.title}」的内容没有变化`, { ok: true, unchanged: true, note: noteSummary(current) })
  }
  if (ctx.confirmWrites) {
    const changed = [
      title !== undefined && title !== current.title ? '标题' : '',
      content !== undefined && content !== current.content ? '正文' : '',
    ].filter(Boolean).join('、')
    const allowed = await confirmAction(ctx, {
      kind: 'update',
      title: current.title,
      detail: `将覆盖「${current.title}」的${changed || '内容'}。\n新正文预览：${preview(nextContent)}`,
    })
    if (!allowed) return fail('修改笔记', '用户取消了修改')
  }
  const note = await storage.updateNote(id, {
    ...(title !== undefined ? { title } : {}),
    ...(content !== undefined ? { content } : {}),
  })
  if (!note) return fail('修改笔记', '原笔记不存在，可能已被删除')
  return ok(`更新「${note.title}」`, note.id !== id ? `已更新，标题变化后 id 变为 ${note.id}` : '已更新笔记', {
    ok: true,
    previousId: id,
    note: noteSummary(note),
  })
}

async function deleteNote(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const id = readText(args, 'id', 200)
  if (!id) return fail('删除笔记', 'id 不能为空')
  const note = await findNote(storage, id)
  if (!note) return fail('删除笔记', `找不到 id 为「${id}」的笔记`)
  if (ctx.confirmWrites) {
    const allowed = await confirmAction(ctx, {
      kind: 'delete',
      title: note.title,
      detail: `将永久删除「${note.title}」（${note.id}）。此操作无法撤销。`,
    })
    if (!allowed) return fail('删除笔记', '用户取消了删除')
  }
  const removed = await storage.deleteNote(id)
  if (!removed) return fail('删除笔记', '删除失败，笔记可能已被移动或删除')
  return ok(`删除「${note.title}」`, `已删除「${note.title}」`, {
    ok: true,
    deleted: true,
    note: noteSummary(note),
  })
}

async function listFolders(ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  if (typeof storage.folders !== 'function') {
    return ok('查看分类', '当前存储不支持分类', { ok: true, supported: false, folders: [] })
  }
  const folders = storage.folders()
  return ok('查看分类', folders.length ? `共有 ${folders.length} 个分类` : '还没有分类', {
    ok: true,
    supported: true,
    folders,
  })
}

async function createFolder(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const storage = requireStorage(ctx)
  const name = readText(args, 'name', 40)
  if (!name) return fail('新建分类', 'name 不能为空')
  if (typeof storage.createFolder !== 'function') return fail('新建分类', '当前存储不支持新建分类')
  if (typeof storage.folders === 'function' && storage.folders().includes(name)) {
    return ok('分类已存在', `分类「${name}」已存在`, { ok: true, folder: name, existed: true })
  }
  const folder = await storage.createFolder(name)
  return ok(`新建分类「${folder}」`, `已新建分类「${folder}」`, { ok: true, folder })
}

async function snapshotScreen(ctx: ToolContext): Promise<ToolOutcome> {
  const screen = requireScreen(ctx)
  let permission = await screen.permission()
  if (permission !== 'granted' && typeof screen.requestPermission === 'function') {
    permission = await screen.requestPermission()
  }
  if (permission !== 'granted') {
    return fail('读取屏幕', permission === 'unavailable' ? '屏幕服务不可用，请确认已在 Android 真机上启用' : '尚未获得 Shizuku 屏幕权限，请先在插件管理中授权')
  }
  const snapshot = await screen.snapshot()
  const parsed = parseScreenXml(snapshot.xml)
  const clickable = parsed.nodes.filter(node => node.clickable).length
  const entry: ScreenCacheEntry = { at: Date.now(), nodes: parsed.nodes, ...(parsed.nodes.length ? {} : { raw: cut(snapshot.xml, CONTENT_LIMIT) }) }
  ctx.screenCache.set(snapshot.id, entry)
  expireScreenCache(ctx)
  return ok(
    '读取屏幕',
    `已读取屏幕，共 ${parsed.nodes.length} 个节点，其中 ${clickable} 个可点击`,
    {
      ok: true,
      snapshotId: snapshot.id,
      ...(snapshot.width ? { width: snapshot.width } : {}),
      ...(snapshot.height ? { height: snapshot.height } : {}),
      count: parsed.nodes.length,
      clickable,
      nodes: parsed.nodes.slice(0, 200),
      ...(parsed.nodes.length ? {} : { raw: cut(snapshot.xml, CONTENT_LIMIT) }),
    },
  )
}

async function tapScreen(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const screen = requireScreen(ctx)
  const snapshotId = readText(args, 'snapshotId', 200)
  if (!snapshotId) return fail('点击屏幕', 'snapshotId 不能为空，请先调用 screen.snapshot')
  const targetId = readText(args, 'targetId', 80)
  let x = readNumber(args, 'x', 0, 100_000)
  let y = readNumber(args, 'y', 0, 100_000)
  const entry = ctx.screenCache.get(snapshotId)
  if (!entry || Date.now() - entry.at > SCREEN_CACHE_TTL) {
    ctx.screenCache.delete(snapshotId)
    return fail('点击屏幕', '快照已过期或不可用，请重新调用 screen.snapshot')
  }
  const target = targetId ? entry.nodes.find(node => node.id === targetId) : undefined
  if (targetId && !target) return fail('点击屏幕', `快照里没有节点「${targetId}」`)
  if (target && !target.clickable) return fail('点击屏幕', `节点「${target.label}」不可点击`)
  if (target) {
    const centerX = Math.round((target.bounds.left + target.bounds.right) / 2)
    const centerY = Math.round((target.bounds.top + target.bounds.bottom) / 2)
    if (x === undefined || y === undefined) {
      x = centerX
      y = centerY
    } else if (!within(target, x, y)) {
      return fail('点击屏幕', `坐标 ${x},${y} 不在节点「${target.label}」范围内`)
    }
  }
  if (x === undefined || y === undefined) return fail('点击屏幕', '请提供 targetId，或同时提供 x 与 y')
  if (typeof screen.tap !== 'function') return fail('点击屏幕', '当前屏幕服务不支持点击')
  const label = target ? `「${target.label}」` : `坐标 ${x},${y}`
  if (ctx.confirmWrites) {
    const allowed = await confirmAction(ctx, {
      kind: 'tap',
      title: titleForTap(target),
      detail: `将在${target ? `「${target.package}」中` : '当前屏幕'}点击${label}（${x}, ${y}）。`,
    })
    if (!allowed) return fail('点击屏幕', '用户取消了点击')
  }
  await screen.tap({ snapshotId, ...(targetId ? { targetId } : {}), x, y })
  ctx.screenCache.delete(snapshotId)
  return ok(`点击${label}`, `已点击${label}`, {
    ok: true,
    snapshotId,
    ...(target ? { targetId: target.id, label: target.label, package: target.package } : {}),
    x,
    y,
  })
}


async function startVirtual(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const width = readNumber(args, 'width', 320, 1920) ?? 720
  const height = readNumber(args, 'height', 480, 2560) ?? 1280
  const densityDpi = readNumber(args, 'densityDpi', 160, 640) ?? 320
  const info = await virtual.start({ width, height, densityDpi })
  ctx.virtualCache.clear()
  return ok('启动虚拟屏', `虚拟屏已启动（display ${info.displayId}，${info.width}×${info.height}）`, {
    ok: true,
    displayId: info.displayId,
    width: info.width,
    height: info.height,
    densityDpi: info.densityDpi,
  })
}

async function stopVirtual(ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  await virtual.stop()
  ctx.virtualCache.clear()
  return ok('停止虚拟屏', '虚拟屏已停止', { ok: true, running: false })
}

async function virtualStatus(ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const status = await virtual.status()
  return ok(
    status.running ? '查看虚拟屏状态' : '虚拟屏未运行',
    status.running
      ? `虚拟屏运行中（display ${status.displayId}，${status.width}×${status.height}）`
      : '虚拟屏尚未启动',
    { ok: true, ...status },
  )
}

async function virtualApps(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const query = readText(args, 'query', 60)
  const apps = await virtual.apps()
  const needle = query ? query.toLowerCase() : ''
  const matches = needle
    ? apps.filter(app => app.label.toLowerCase().includes(needle) || app.packageName.toLowerCase().includes(needle))
    : apps
  const rows = matches.slice(0, query ? 60 : 150).map(app => ({ packageName: app.packageName, label: app.label }))
  return ok(
    '查看可打开的应用',
    query
      ? `共 ${apps.length} 个可启动应用，名称或包名匹配「${query}」的有 ${matches.length} 个`
      : `共找到 ${apps.length} 个可启动应用${apps.length > rows.length ? `，先列出前 ${rows.length} 个；可传 query 过滤` : ''}`,
    {
      ok: true,
      total: apps.length,
      ...(query ? { query } : {}),
      count: rows.length,
      apps: rows,
    },
  )
}

async function launchVirtual(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  let packageName = readText(args, 'packageName', 200)
  let label = packageName ?? ''
  const appName = readText(args, 'app', 80)
  if (!packageName && appName) {
    const apps = await virtual.apps()
    const needle = appName.toLowerCase()
    const exact = apps.filter(app => app.label.toLowerCase() === needle)
    const matches = exact.length ? exact : apps.filter(app => app.label.toLowerCase().includes(needle) || app.packageName.toLowerCase().includes(needle))
    if (!matches.length) return fail('打开应用', `虚拟屏里找不到应用「${appName}」`)
    if (matches.length > 1) {
      return fail('打开应用', `应用名「${appName}」不唯一：${matches.slice(0, 8).map(app => `${app.label}（${app.packageName}）`).join('、')}`)
    }
    packageName = matches[0].packageName
    label = matches[0].label
  }
  if (!packageName) return fail('打开应用', '请提供 packageName 或 app')
  if (!/^[A-Za-z0-9._]{1,200}$/.test(packageName)) return fail('打开应用', 'packageName 格式无效')
  await virtual.launch(packageName)
  await delay(1200)
  ctx.virtualCache.clear()
  const status = await virtual.status()
  const current = status.packageName ?? ''
  const verified = current === packageName
  return ok(
    `打开「${label || packageName}」`,
    verified
      ? `已在虚拟屏打开 ${label || packageName}`
      : `已请求打开 ${label || packageName}，但虚拟屏当前前台是 ${current || '空'}；请先调用 virtualHierarchy 确认真实界面，不要直接点击`,
    {
      ok: verified,
      packageName,
      label: label || packageName,
      current,
      verified,
    },
  )
}

async function virtualHierarchy(ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const status = await virtual.status()
  if (!status.running || status.displayId === undefined) return fail('读取虚拟屏', '虚拟屏尚未启动')
  const snapshot = await virtual.hierarchy()
  const parsed = parseScreenXml(snapshot.xml)
  let nodes = parsed.nodes
  let ocrCount = 0
  // Self-drawn apps expose an empty/unlabelled tree. Fall back to on-device
  // OCR of the frame and turn visible lines into tappable targets.
  const named = parsed.nodes.filter(node => node.label.trim()).length
  if ((parsed.nodes.length === 0 || named < 3) && typeof virtual.ocr === 'function') {
    try {
      const text = await virtual.ocr()
      const sourceWidth = text.width > 0 ? text.width : (status.width ?? 0)
      const sourceHeight = text.height > 0 ? text.height : (status.height ?? 0)
      const scaleX = status.width && sourceWidth ? status.width / sourceWidth : 1
      const scaleY = status.height && sourceHeight ? status.height / sourceHeight : 1
      const pkg = parsed.nodes[0]?.package ?? status.packageName ?? ''
      const lines = text.lines.filter(line => line.text.trim()).slice(0, 120)
      const synthetic = lines.map((line, index): ScreenNode => ({
        id: `ocr-${index}`,
        label: line.text.trim(),
        package: pkg,
        bounds: {
          left: Math.round(line.x * scaleX),
          top: Math.round(line.y * scaleY),
          right: Math.round((line.x + line.width) * scaleX),
          bottom: Math.round((line.y + line.height) * scaleY),
        },
        clickable: true,
        source: 'ocr',
      }))
      nodes = [...parsed.nodes.map(node => ({ ...node, source: node.source ?? 'tree' as const })), ...synthetic]
      ocrCount = synthetic.length
    } catch {
      // OCR is a fallback; keep the accessibility result when it is unavailable.
    }
  }
  ctx.virtualCache.set(status.displayId, nodes)
  const clickable = nodes.filter(node => node.clickable).length
  const summary = nodes.length
    ? `虚拟屏共 ${nodes.length} 个节点（无障碍 ${parsed.nodes.length} 个${ocrCount ? `，画面文字 ${ocrCount} 行` : ''}），其中 ${clickable} 个可点击`
    : '虚拟屏没有返回可读节点，画面文字识别也没有结果。请确认应用已启动；不要盲目点击坐标'
  return ok('读取虚拟屏', summary, {
    ok: true,
    displayId: status.displayId,
    width: status.width,
    height: status.height,
    count: nodes.length,
    clickable,
    ...(ocrCount ? { ocr: true, ocrCount } : {}),
    nodes: nodes.slice(0, 200),
    ...(nodes.length ? {} : { raw: cut(snapshot.xml, 8000) }),
  })
}

async function tapVirtual(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const status = await virtual.status()
  if (!status.running || status.displayId === undefined) return fail('点击虚拟屏', '虚拟屏尚未启动')
  const width = status.width ?? 1080
  const height = status.height ?? 1920
  const targetId = readText(args, 'targetId', 80)
  let x = readNumber(args, 'x', 0, width - 1)
  let y = readNumber(args, 'y', 0, height - 1)
  const nodes = ctx.virtualCache.get(status.displayId) ?? []
  const target = targetId ? nodes.find(node => node.id === targetId) : undefined
  if (targetId && !target) return fail('点击虚拟屏', `没有节点「${targetId}」，请先调用 screen.virtualHierarchy`)
  if (target && !target.clickable) return fail('点击虚拟屏', `节点「${target.label}」不可点击`)
  if (target) {
    const centerX = Math.round((target.bounds.left + target.bounds.right) / 2)
    const centerY = Math.round((target.bounds.top + target.bounds.bottom) / 2)
    if (x === undefined || y === undefined) {
      x = centerX
      y = centerY
    } else if (!within(target, x, y)) {
      return fail('点击虚拟屏', `坐标 ${x},${y} 不在节点「${target.label}」范围内`)
    }
  }
  if (x === undefined || y === undefined) return fail('点击虚拟屏', '请提供 targetId，或同时提供 x 与 y')
  if (x < 0 || y < 0 || x >= width || y >= height) return fail('点击虚拟屏', `坐标 ${x},${y} 超出虚拟屏 ${width}×${height}`)
  const label = target ? `「${target.label}」` : `坐标 ${x},${y}`
  if (ctx.confirmWrites) {
    const allowed = await confirmAction(ctx, {
      kind: 'tap',
      title: `点击虚拟屏${target ? `「${target.label}」` : ''}`,
      detail: `将在虚拟屏${target ? `的「${target.package}」中` : ''}点击${label}（${x}, ${y}）。`,
    })
    if (!allowed) return fail('点击虚拟屏', '用户取消了点击')
  }
  await virtual.tap({ x, y })
  await delay(350)
  ctx.virtualCache.delete(status.displayId)
  return ok(`点击虚拟屏${label}`, `已点击${label}`, {
    ok: true,
    displayId: status.displayId,
    ...(target ? { targetId: target.id, label: target.label, package: target.package } : {}),
    x,
    y,
  })
}

async function swipeVirtual(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const status = await virtual.status()
  if (!status.running || status.displayId === undefined) return fail('滑动虚拟屏', '虚拟屏尚未启动')
  const width = status.width ?? 1080
  const height = status.height ?? 1920
  const x1 = readNumber(args, 'x1', 0, width - 1)
  const y1 = readNumber(args, 'y1', 0, height - 1)
  const x2 = readNumber(args, 'x2', 0, width - 1)
  const y2 = readNumber(args, 'y2', 0, height - 1)
  if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
    return fail('滑动虚拟屏', '请提供 x1、y1、x2、y2')
  }
  const duration = readNumber(args, 'duration', 60, 2000) ?? 300
  if (ctx.confirmWrites) {
    const allowed = await confirmAction(ctx, {
      kind: 'tap',
      title: '滑动虚拟屏',
      detail: `将在虚拟屏从 (${x1}, ${y1}) 滑动到 (${x2}, ${y2})，持续 ${duration}ms。`,
    })
    if (!allowed) return fail('滑动虚拟屏', '用户取消了滑动')
  }
  await virtual.swipe({ x1, y1, x2, y2, duration })
  await delay(350)
  ctx.virtualCache.delete(status.displayId)
  return ok('滑动虚拟屏', '已执行滑动', { ok: true, displayId: status.displayId, x1, y1, x2, y2, duration })
}

async function keyVirtual(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
  const virtual = requireVirtual(ctx)
  const key = readText(args, 'key', 20)?.toLowerCase()
  const allowed = ['back', 'enter', 'delete', 'tab', 'escape'] as const
  if (!key || !(allowed as readonly string[]).includes(key)) {
    return fail('虚拟屏按键', 'key 必须是 back、enter、delete、tab 或 escape；虚拟屏不发送 Home/最近任务')
  }
  if (ctx.confirmWrites && (key === 'enter' || key === 'delete')) {
    const approved = await confirmAction(ctx, {
      kind: 'tap',
      title: `虚拟屏按键：${key}`,
      detail: `将向虚拟屏发送 ${key} 键，可能提交或修改输入框内容。`,
    })
    if (!approved) return fail('虚拟屏按键', '用户取消了按键')
  }
  await virtual.key(key as typeof allowed[number])
  await delay(300)
  ctx.virtualCache.clear()
  return ok('虚拟屏按键', `已发送 ${key} 键`, { ok: true, key })
}

function titleForTap(target: ScreenNode | undefined): string {
  return target ? `点击「${target.label}」` : '点击屏幕'
}

function within(node: ScreenNode, x: number, y: number): boolean {
  return x >= node.bounds.left && x <= node.bounds.right && y >= node.bounds.top && y <= node.bounds.bottom
}

function expireScreenCache(ctx: ToolContext) {
  const now = Date.now()
  for (const [id, entry] of ctx.screenCache) {
    if (now - entry.at > SCREEN_CACHE_TTL) ctx.screenCache.delete(id)
  }
  while (ctx.screenCache.size > 4) {
    const first = ctx.screenCache.keys().next().value
    if (typeof first !== 'string') break
    ctx.screenCache.delete(first)
  }
}

const BOUNDS = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/

export function parseScreenXml(xml: string): { nodes: ScreenNode[]; raw?: string } {
  if (typeof DOMParser !== 'undefined') {
    try {
      const document = new DOMParser().parseFromString(xml, 'application/xml')
      const nodes: ScreenNode[] = []
      for (const element of Array.from(document.querySelectorAll('node'))) {
        if (nodes.length >= 300) break
        const bounds = BOUNDS.exec(element.getAttribute('bounds') ?? '')
        if (!bounds) continue
        const label = (element.getAttribute('label') || element.getAttribute('text') || element.getAttribute('content-desc') || '').replace(/\s+/g, ' ').trim()
        const pkg = element.getAttribute('package') ?? ''
        const id = element.getAttribute('id') ?? ''
        if (!label || !id) continue
        nodes.push({
          id: cut(id, 40),
          label: cut(label, 120),
          package: cut(pkg, 120),
          clickable: element.getAttribute('clickable') === 'true',
          bounds: {
            left: Number(bounds[1]),
            top: Number(bounds[2]),
            right: Number(bounds[3]),
            bottom: Number(bounds[4]),
          },
        })
      }
      return { nodes }
    } catch {
      // Fall through to the XML shape produced by the native screen service.
    }
  }
  const nodes: ScreenNode[] = []
  const pattern = /<node\b([^>]*)\/?>/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(xml)) && nodes.length < 300) {
    const attrs = match[1]
    const get = (name: string) => {
      const attr = new RegExp(`${name}="([^"]*)"`).exec(attrs)
      return attr ? decodeXml(attr[1]) : ''
    }
    const bounds = BOUNDS.exec(get('bounds'))
    if (!bounds) continue
    const label = (get('label') || get('text') || get('content-desc')).replace(/\s+/g, ' ').trim()
    const id = get('id')
    if (!label || !id) continue
    nodes.push({
      id: cut(id, 40),
      label: cut(label, 120),
      package: cut(get('package'), 120),
      clickable: get('clickable') === 'true',
      bounds: {
        left: Number(bounds[1]),
        top: Number(bounds[2]),
        right: Number(bounds[3]),
        bottom: Number(bounds[4]),
      },
    })
  }
  return { nodes, ...(nodes.length ? {} : { raw: cut(xml, CONTENT_LIMIT) }) }
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export function serializeToolData(data: unknown): string {
  let text: string
  try {
    text = JSON.stringify(data)
  } catch {
    text = JSON.stringify({ ok: false, error: '工具结果无法序列化' })
  }
  if (typeof text !== 'string') text = '{"ok":false,"error":"工具结果为空"}'
  if (text.length <= OBSERVATION_LIMIT) return text
  return `${text.slice(0, OBSERVATION_LIMIT)}…（工具结果过长，已截断）`
}
