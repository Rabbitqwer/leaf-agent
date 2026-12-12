import type { Component, Context, Fiber } from 'cordis'

/** Opaque token issued by the host after a user chooses a bundle. */
export type ExtensionBundleRef = string

export interface ExtensionManifest {
  readonly id: string
  readonly version: string
  readonly hostApi: string
  readonly module: string
  readonly sha256: string
}

export interface ExtensionBundle {
  /** Exact UTF-8 JSON bytes. */
  readonly manifest: Uint8Array
  /** Raw 64-byte ECDSA P-256 signature (IEEE P1363 encoding). */
  readonly signature: Uint8Array
  readonly module: Uint8Array
}

export interface ExtensionService {
  install(bundleRef: ExtensionBundleRef): Promise<void>
  update(id: string, bundleRef: ExtensionBundleRef): Promise<void>
  uninstall(id: string): Promise<void>
}

export interface ExtensionCatalogEntry {
  readonly id: string
  readonly version: string
  readonly module: string
  /** SHA-256 of the artifact corresponding to this bundled component. */
  readonly sha256: string
  readonly component: Component<void>
  /** Extension-provided Cordis services to isolate in each activation. */
  readonly privateServices?: readonly string[]
}

export interface ExtensionsOptions {
  /** Host-pinned ECDSA P-256 public key in DER/SPKI format. */
  readonly pinnedPublicKey: Uint8Array
  /** Exact host API version supported by this host. */
  readonly hostApiVersion: string
  readonly catalog: readonly ExtensionCatalogEntry[]
  /** Resolve only tokens issued by the trusted host selection flow. */
  readonly readBundle: (reference: ExtensionBundleRef, signal: AbortSignal) => Promise<ExtensionBundle>
}

declare module 'cordis' {
  interface Context { extensions: ExtensionService }
}

const identifier = /^[a-z0-9][a-z0-9._-]{0,127}$/
const version = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const sha256 = /^[a-f0-9]{64}$/

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}

function catalogKey({ id, version, module, sha256 }: Omit<ExtensionManifest, 'hostApi'>) {
  return JSON.stringify([id, version, module, sha256])
}

function parseManifest(bytes: Uint8Array): ExtensionManifest {
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Partial<ExtensionManifest> | null
  if (!data || !matches(data.id, identifier) || !matches(data.module, identifier)
    || !matches(data.version, version) || !matches(data.hostApi, version) || !matches(data.sha256, sha256)) {
    throw new Error('Invalid extension manifest')
  }
  return { id: data.id, module: data.module, version: data.version, hostApi: data.hostApi, sha256: data.sha256 }
}

export async function extensionsPlugin(ctx: Context, options: ExtensionsOptions) {
  const { hostApiVersion, readBundle } = options
  if (!matches(hostApiVersion, version)) throw new Error('Invalid host API version')
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is required to verify extensions')
  const catalog = new Map<string, Pick<ExtensionCatalogEntry, 'component' | 'privateServices'>>()
  for (const entry of options.catalog) {
    const key = catalogKey(entry)
    if (catalog.has(key)) throw new Error('Duplicate extension catalog entry')
    catalog.set(key, { component: entry.component, privateServices: [...(entry.privateServices ?? [])] })
  }
  const key = await subtle.importKey('spki', new Uint8Array(options.pinnedPublicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const controller = new AbortController()
  const { signal } = controller
  const installed = new Map<string, Fiber>()
  const queues = new Map<string, Promise<void>>()

  async function serial(id: string, task: () => Promise<void>): Promise<void> {
    const previous = queues.get(id) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(() => {
      signal.throwIfAborted()
      return task()
    })
    queues.set(id, current)
    try { await current }
    finally { if (queues.get(id) === current) queues.delete(id) }
  }

  async function load(ref: ExtensionBundleRef) {
    signal.throwIfAborted()
    if (typeof ref !== 'string' || !ref.length) throw new Error('Invalid extension bundle reference')
    const bundle = await readBundle(ref, signal)
    signal.throwIfAborted()
    if (!(bundle?.manifest instanceof Uint8Array) || !(bundle.signature instanceof Uint8Array)
      || bundle.signature.byteLength !== 64 || !(bundle.module instanceof Uint8Array)) {
      throw new Error('Invalid signed extension bundle')
    }
    // The reader may own mutable byte arrays. Use the same snapshots for verification and parsing.
    const manifestBytes = new Uint8Array(bundle.manifest)
    const signature = new Uint8Array(bundle.signature)
    const moduleBytes = new Uint8Array(bundle.module)
    if (!await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, manifestBytes)) {
      throw new Error('Extension signature verification failed')
    }
    const manifest = parseManifest(manifestBytes)
    if (manifest.hostApi !== hostApiVersion) throw new Error('Incompatible extension host API version')
    const entry = catalog.get(catalogKey(manifest))
    if (!entry) throw new Error('Extension module is not in the trusted host catalog')
    const digest = new Uint8Array(await subtle.digest('SHA-256', moduleBytes))
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    if (hex !== manifest.sha256) throw new Error('Extension module integrity verification failed')
    signal.throwIfAborted()
    return { manifest, entry }
  }

  async function activate({ manifest, entry }: Awaited<ReturnType<typeof load>>, previous?: Fiber) {
    let scope = ctx.isolate('extensions')
    for (const name of entry.privateServices ?? []) scope = scope.isolate(name)
    const candidate = scope.use(entry.component)
    try {
      await candidate
      // Cordis also resolves its thenable for fibers waiting on injections.
      if (!candidate.isReady) throw new Error(`Extension ${manifest.id} did not become active (check required services)`)
      signal.throwIfAborted()
    } catch (error) {
      await candidate.dispose()
      throw error
    }
    installed.set(manifest.id, candidate)
    await previous?.dispose()
  }

  const service: ExtensionService = {
    async install(ref) {
      const verified = await load(ref)
      const { id } = verified.manifest
      await serial(id, async () => {
        if (installed.has(id)) throw new Error(`Extension ${id} is already installed`)
        await activate(verified)
      })
    },
    async update(id, ref) {
      await serial(id, async () => {
        const old = installed.get(id)
        if (!old) throw new Error(`Extension ${id} is not installed`)
        const verified = await load(ref)
        if (verified.manifest.id !== id) throw new Error('Updated extension ID does not match installed extension')
        await activate(verified, old)
      })
    },
    async uninstall(id) {
      await serial(id, async () => {
        const active = installed.get(id)
        if (!active) return
        await active.dispose()
        installed.delete(id)
      })
    },
  }
  // Cordis owns disposal of every child fiber, including in-flight candidates.
  ctx.effect(() => () => {
    controller.abort(new Error('Extensions service has been disposed'))
    installed.clear()
  })
  return ctx.provide('extensions', service)
}

export default extensionsPlugin
