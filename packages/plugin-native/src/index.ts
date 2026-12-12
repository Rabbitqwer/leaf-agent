import { Capacitor, registerPlugin } from '@capacitor/core'
import type { Context } from 'cordis'

export type PermissionStatus = 'unavailable' | 'denied' | 'granted'
export interface ScreenSnapshot { readonly id: string; readonly xml: string }
export interface ScreenTap { readonly snapshotId: string; readonly x: number; readonly y: number; readonly targetId?: string }
export interface VirtualDisplayOptions {
  readonly width?: number
  readonly height?: number
  readonly densityDpi?: number
  readonly packageName?: string
}
export interface VirtualDisplayInfo {
  readonly displayId: number
  readonly width: number
  readonly height: number
  readonly densityDpi: number
}
export interface VirtualScreenStatus {
  readonly running: boolean
  readonly displayId?: number
  readonly width?: number
  readonly height?: number
  readonly packageName?: string
}
export interface VirtualScreenText {
  readonly width: number
  readonly height: number
  readonly lines: readonly {
    readonly text: string
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }[]
}

export interface VirtualScreenFrame {
  /** data:image/jpeg;base64,... */
  readonly image: string
  readonly bytes: number
}
export interface VirtualApp {
  readonly packageName: string
  readonly label: string
}
export type VirtualOcrModelState = 'ready' | 'downloading' | 'unavailable' | 'failed'
export interface VirtualOcrModel {
  readonly ready: boolean
  readonly state: VirtualOcrModelState
}
export interface VirtualScreenService {
  start(options?: VirtualDisplayOptions): Promise<VirtualDisplayInfo>
  stop(): Promise<void>
  status(): Promise<VirtualScreenStatus>
  frame(): Promise<VirtualScreenFrame>
  hierarchy(): Promise<ScreenSnapshot>
  ocr(): Promise<VirtualScreenText>
  /** Probe the optional OCR models; the first probe starts their download. */
  ocrModel(): Promise<VirtualOcrModel>
  tap(options: { readonly x: number; readonly y: number }): Promise<void>
  swipe(options: {
    readonly x1: number
    readonly y1: number
    readonly x2: number
    readonly y2: number
    readonly duration?: number
  }): Promise<void>
  key(key: 'back' | 'enter' | 'delete' | 'tab' | 'escape'): Promise<void>
  launch(packageName: string): Promise<void>
  apps(): Promise<readonly VirtualApp[]>
  /** Show the virtual display in a draggable system overlay. */
  overlay(): Promise<void>
  closeOverlay(): Promise<void>
}
export interface ScreenService {
  permission(): Promise<PermissionStatus>
  requestPermission(): Promise<PermissionStatus>
  snapshot(): Promise<ScreenSnapshot>
  tap(options: ScreenTap): Promise<void>
  /** Independent, launchable display; available on Android with Shizuku. */
  readonly virtual: VirtualScreenService
}
export interface SecretsService {
  has(alias: string): Promise<boolean>
  set(alias: string, value: string): Promise<void>
  remove(alias: string): Promise<boolean>
}
/** Shared Shizuku authorization, usable by any trusted native plugin. */
export interface ShizukuService {
  permission(): Promise<PermissionStatus>
  requestPermission(): Promise<PermissionStatus>
}

declare module 'cordis' {
  interface Context {
    screen: ScreenService
    secrets: SecretsService
    shizuku: ShizukuService
  }
}

interface ScreenBridge {
  permission(): Promise<{ status: PermissionStatus }>
  requestPermission(): Promise<{ status: PermissionStatus }>
  snapshot(): Promise<ScreenSnapshot>
  tap(options: ScreenTap): Promise<void>
}
interface VirtualScreenBridge {
  start(options: VirtualDisplayOptions): Promise<VirtualDisplayInfo>
  stop(): Promise<void>
  status(): Promise<VirtualScreenStatus>
  frame(): Promise<VirtualScreenFrame>
  hierarchy(): Promise<{ xml: string }>
  ocr(): Promise<VirtualScreenText>
  ocrModel(): Promise<VirtualOcrModel>
  tap(options: { x: number; y: number }): Promise<void>
  swipe(options: { x1: number; y1: number; x2: number; y2: number; duration?: number }): Promise<void>
  key(options: { key: string }): Promise<void>
  launch(options: { packageName: string }): Promise<void>
  apps(): Promise<{ apps: VirtualApp[] }>
  overlay(): Promise<void>
  closeOverlay(): Promise<void>
}
interface ShizukuBridge {
  permission(): Promise<{ status: PermissionStatus }>
  requestPermission(): Promise<{ status: PermissionStatus }>
}
interface SecretsBridge {
  has(options: { owner: string; alias: string }): Promise<{ exists: boolean }>
  set(options: { owner: string; alias: string; value: string }): Promise<void>
  remove(options: { owner: string; alias: string }): Promise<{ removed: boolean }>
}
const native = registerPlugin<ScreenBridge & ShizukuBridge>('ShizukuNative')
const virtualNative = registerPlugin<VirtualScreenBridge>('VirtualScreenNative')
const secrets = registerPlugin<SecretsBridge>('SecureStorageNative')
const available = (name: string) => Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable(name)

function requireNative(name: string) {
  if (!available(name)) throw Object.assign(new Error(`${name} is unavailable on this host`), { code: 'UNAVAILABLE' })
}

export function shizukuPlugin(ctx: Context) {
  const service: ShizukuService = {
    async permission() {
      return available('ShizukuNative') ? (await native.permission()).status : 'unavailable'
    },
    async requestPermission() {
      return available('ShizukuNative') ? (await native.requestPermission()).status : 'unavailable'
    },
  }
  return ctx.provide('shizuku', service)
}

export function screenPlugin(ctx: Context) {
  const service: ScreenService = {
    async permission() {
      return available('ShizukuNative') ? (await native.permission()).status : 'unavailable'
    },
    async requestPermission() {
      return available('ShizukuNative') ? (await native.requestPermission()).status : 'unavailable'
    },
    async snapshot() {
      requireNative('ShizukuNative')
      return native.snapshot()
    },
    async tap(options) {
      requireNative('ShizukuNative')
      return native.tap(options)
    },
    virtual: {
      async start(options = {}) {
        requireNative('VirtualScreenNative')
        return virtualNative.start(options)
      },
      async stop() {
        requireNative('VirtualScreenNative')
        await virtualNative.stop()
      },
      async status() {
        requireNative('VirtualScreenNative')
        return virtualNative.status()
      },
      async frame() {
        requireNative('VirtualScreenNative')
        return virtualNative.frame()
      },
      async hierarchy() {
        requireNative('VirtualScreenNative')
        const result = await virtualNative.hierarchy()
        return { id: String(Date.now()), xml: result.xml }
      },
      async ocr() {
        requireNative('VirtualScreenNative')
        return virtualNative.ocr()
      },
      async ocrModel() {
        requireNative('VirtualScreenNative')
        return virtualNative.ocrModel()
      },
      async tap(options) {
        requireNative('VirtualScreenNative')
        await virtualNative.tap(options)
      },
      async swipe(options) {
        requireNative('VirtualScreenNative')
        await virtualNative.swipe(options)
      },
      async key(key) {
        requireNative('VirtualScreenNative')
        await virtualNative.key({ key })
      },
      async launch(packageName) {
        requireNative('VirtualScreenNative')
        await virtualNative.launch({ packageName })
      },
      async apps() {
        requireNative('VirtualScreenNative')
        return (await virtualNative.apps()).apps
      },
      async overlay() {
        requireNative('VirtualScreenNative')
        await virtualNative.overlay()
      },
      async closeOverlay() {
        requireNative('VirtualScreenNative')
        await virtualNative.closeOverlay()
      },
    },
  }
  return ctx.provide('screen', service)
}

/** The trusted host selects the owner once, while alias is supplied by service callers. */
export function secretsPlugin(ctx: Context, { owner }: { owner: string }) {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(owner)) throw new TypeError('Invalid secrets owner')
  const service: SecretsService = {
    async has(alias) {
      requireNative('SecureStorageNative')
      return (await secrets.has({ owner, alias })).exists
    },
    async set(alias, value) {
      requireNative('SecureStorageNative')
      await secrets.set({ owner, alias, value })
    },
    async remove(alias) {
      requireNative('SecureStorageNative')
      return (await secrets.remove({ owner, alias })).removed
    },
  }
  return ctx.provide('secrets', service)
}
