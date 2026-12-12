export type AgentRole = 'user' | 'assistant'

export interface AgentMessage {
  readonly role: AgentRole
  readonly content: string
}

export interface AgentNote {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly folder?: string
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly favorite?: boolean
}

export interface AgentStorageService {
  getNotes(): Promise<readonly AgentNote[]>
  getNote(id: string): Promise<AgentNote | undefined>
  createNote(input: { title: string; content: string }, folder?: string): Promise<AgentNote>
  updateNote(id: string, patch: { title?: string; content?: string }): Promise<AgentNote | undefined>
  deleteNote(id: string): Promise<boolean>
  folders?(): readonly string[]
  createFolder?(name: string): Promise<string>
}

export interface AgentGatewayStreamRequest {
  readonly providerId: string
  readonly model: string
  readonly messages: readonly { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }[]
  readonly signal?: AbortSignal
  readonly temperature?: number
  readonly maxTokens?: number
}

export interface AgentGatewayService {
  providers(): readonly { readonly id: string; readonly name: string; readonly models?: readonly string[] }[]
  stream(request: AgentGatewayStreamRequest): AsyncIterable<string>
}

export interface AgentAiStreamRequest {
  readonly route: string
  readonly model: string
  readonly messages: readonly { readonly role: 'system' | 'user' | 'assistant'; readonly content: string }[]
  readonly signal?: AbortSignal
  readonly temperature?: number
  readonly maxTokens?: number
}

export interface AgentAiService {
  stream(request: AgentAiStreamRequest): AsyncIterable<string>
}

export type AgentPermission = 'unavailable' | 'denied' | 'granted' | 'unknown'

export interface AgentScreenSnapshot {
  readonly id: string
  readonly xml: string
  readonly width?: number
  readonly height?: number
}

export interface AgentVirtualDisplayInfo {
  readonly displayId: number
  readonly width: number
  readonly height: number
  readonly densityDpi: number
}

export interface AgentVirtualScreenStatus {
  readonly running: boolean
  readonly displayId?: number
  readonly width?: number
  readonly height?: number
  readonly packageName?: string
}

export interface AgentVirtualTextLine {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface AgentVirtualApp {
  readonly packageName: string
  readonly label: string
}

export interface AgentVirtualScreenService {
  start(options?: { width?: number; height?: number; densityDpi?: number; packageName?: string }): Promise<AgentVirtualDisplayInfo>
  stop(): Promise<void>
  status(): Promise<AgentVirtualScreenStatus>
  frame(): Promise<{ image: string; bytes: number }>
  hierarchy(): Promise<AgentScreenSnapshot>
  ocr(): Promise<{ width: number; height: number; lines: readonly AgentVirtualTextLine[] }>
  tap(options: { x: number; y: number }): Promise<void>
  swipe(options: { x1: number; y1: number; x2: number; y2: number; duration?: number }): Promise<void>
  key(key: 'back' | 'enter' | 'delete' | 'tab' | 'escape'): Promise<void>
  launch(packageName: string): Promise<void>
  apps(): Promise<readonly AgentVirtualApp[]>
  overlay(): Promise<void>
  closeOverlay(): Promise<void>
}

export interface AgentScreenService {
  permission(): Promise<AgentPermission>
  requestPermission?(): Promise<AgentPermission>
  snapshot(): Promise<AgentScreenSnapshot>
  tap?(args: { snapshotId: string; targetId?: string; x?: number; y?: number }): Promise<void>
  /** Independent launchable display. Missing on hosts without native support. */
  readonly virtual?: AgentVirtualScreenService
}

export type AgentPlacement = 'home-top' | 'sidebar-extra' | 'settings-top' | 'none'

export interface AgentPluginOptions {
  readonly showPanel?: boolean
  readonly placement?: AgentPlacement
  readonly providerId?: string
  readonly model?: string
  /** Number of model rounds; each round may run any number of tools. */
  readonly rounds?: number
  /** @deprecated Use rounds; kept for old saved configurations. */
  readonly maxSteps?: number
  readonly confirmWrites?: boolean
}

export interface AgentConfirmation {
  readonly kind: 'delete' | 'update' | 'tap'
  readonly title: string
  readonly detail: string
}

export interface AgentRunOptions {
  readonly signal?: AbortSignal
  readonly history?: readonly AgentMessage[]
  readonly confirm?: (request: AgentConfirmation) => Promise<boolean>
}

export type AgentEvent =
  | { readonly type: 'thinking'; readonly step: number }
  | { readonly type: 'plan'; readonly steps: readonly string[] }
  | {
      readonly type: 'tool'
      readonly tool: string
      readonly title: string
      readonly detail?: string
      readonly ok: boolean
    }
  | { readonly type: 'final'; readonly text: string }
  | { readonly type: 'error'; readonly message: string }

export interface AgentStatus {
  readonly ready: boolean
  readonly label: string
  readonly detail: string
}

export interface AgentService {
  run(command: string, options?: AgentRunOptions): AsyncIterable<AgentEvent>
  status(): AgentStatus
}

export interface AgentBackends {
  storage(): AgentStorageService | undefined
  gateway(): AgentGatewayService | undefined
  ai(): AgentAiService | undefined
  screen?(): AgentScreenService | undefined
}
