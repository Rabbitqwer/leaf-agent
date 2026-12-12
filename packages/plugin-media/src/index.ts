import type { Context } from 'cordis'

/** A host-issued opaque handle, never interpreted as a file path or URL. */
export interface MediaRef {
  readonly id: string
}

export interface MediaOperationOptions {
  readonly signal?: AbortSignal
}

export interface MediaBackend {
  readonly mimeTypes: readonly string[]
  recognize(blob: Blob, options: { readonly signal: AbortSignal }): Promise<string>
}

export interface MediaService {
  transcribe(audioRef: MediaRef, options?: MediaOperationOptions): Promise<string>
  ocr(imageRef: MediaRef, options?: MediaOperationOptions): Promise<string>
}

export interface MediaOptions {
  /** Resolve only handles issued for media explicitly selected by the user. */
  readonly resolve: (ref: MediaRef, options: { readonly signal: AbortSignal }) => Promise<Blob>
  readonly transcription?: MediaBackend
  readonly ocr?: MediaBackend
}

export type MediaErrorCode = 'unavailable' | 'invalid-ref' | 'unsupported-format' | 'permission-denied' | 'invalid-response' | 'disposed'

export class MediaError extends Error {
  constructor(readonly code: MediaErrorCode, message: string) {
    super(message)
    this.name = 'MediaError'
  }
}

declare module 'cordis' {
  interface Context {
    media: MediaService
  }
}

/** Wait interruptibly even when an external backend ignores its signal. */
async function interruptible<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([Promise.resolve().then(() => {
      signal.throwIfAborted()
      return work()
    }), cancelled])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

export function mediaPlugin(ctx: Context, options: MediaOptions) {
  if (typeof options?.resolve !== 'function') throw new TypeError('mediaPlugin requires a host media resolver')
  const { resolve, transcription, ocr } = options
  const pending = new Set<AbortController>()
  let disposed = false

  async function recognize(ref: MediaRef, backend: MediaBackend | undefined, operation: MediaOperationOptions): Promise<string> {
    if (disposed) throw new MediaError('disposed', 'Media plugin has been disposed')
    operation.signal?.throwIfAborted()
    if (!ref || typeof ref !== 'object' || typeof ref.id !== 'string' || !ref.id.trim()) {
      throw new MediaError('invalid-ref', 'Expected a user-selected media handle with a nonempty id')
    }
    if (!backend) throw new MediaError('unavailable', 'No backend is configured for this media operation')
    const controller = new AbortController()
    const cancel = () => controller.abort(operation.signal?.reason)
    operation.signal?.addEventListener('abort', cancel, { once: true })
    pending.add(controller)
    const { signal } = controller
    try {
      const blob = await interruptible(() => resolve(ref, { signal }), signal)
      if (!(blob instanceof Blob) || blob.size === 0 || !backend.mimeTypes.includes(blob.type.toLowerCase())) {
        throw new MediaError('unsupported-format', 'Media is empty or its MIME type is not supported by this backend')
      }
      const text = await interruptible(() => backend.recognize(blob, { signal }), signal)
      signal.throwIfAborted()
      if (typeof text !== 'string') throw new MediaError('invalid-response', 'Media backend must return text')
      return text
    } finally {
      operation.signal?.removeEventListener('abort', cancel)
      pending.delete(controller)
    }
  }

  ctx.effect(() => () => {
    disposed = true
    for (const controller of pending) controller.abort(new MediaError('disposed', 'Media plugin has been disposed'))
    pending.clear()
  })
  const service: MediaService = {
    transcribe: (ref, operation = {}) => recognize(ref, transcription, operation),
    ocr: (ref, operation = {}) => recognize(ref, ocr, operation),
  }
  return ctx.provide('media', service)
}

export interface HttpMediaBackendOptions {
  readonly endpoint: string
  readonly mimeTypes: readonly string[]
  /** File name extension must match the resolved Blob MIME type. */
  readonly filename: (mimeType: string) => string
  /** Consult host consent UI/policy for each upload. Return false to prevent upload. */
  readonly authorizeUpload: (blob: Blob, options: { readonly endpoint: string; readonly signal: AbortSignal }) => Promise<boolean>
  readonly headers?: Readonly<Record<string, string>>
  readonly fields?: Readonly<Record<string, string>>
  readonly fetch?: typeof globalThis.fetch
}

/** Multipart `file` upload with a JSON `{ text: string }` response. No fallback or redirects. */
export function createHttpMediaBackend(options: HttpMediaBackendOptions): MediaBackend {
  const endpoint = new URL(options.endpoint)
  const loopback = endpoint.hostname === 'localhost' || endpoint.hostname === '127.0.0.1' || endpoint.hostname === '[::1]'
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && loopback)) {
    throw new TypeError('Media endpoint must use HTTPS (HTTP is allowed for loopback only)')
  }
  if (endpoint.username || endpoint.password) throw new TypeError('Use headers for endpoint credentials')
  const url = endpoint.href
  const { authorizeUpload, filename } = options
  if (typeof authorizeUpload !== 'function') throw new TypeError('Media uploads require an authorization callback')
  if (!options.fetch && typeof globalThis.fetch !== 'function') throw new MediaError('unavailable', 'Fetch API is unavailable')
  const request = options.fetch ?? globalThis.fetch.bind(globalThis)
  const headers = new Headers(options.headers)
  const fields = Object.entries(options.fields ?? {})
  const mimeTypes = Object.freeze([...options.mimeTypes])
  if (headers.has('content-type')) throw new TypeError('Multipart Content-Type is set automatically')
  if (fields.some(([key]) => key === 'file')) throw new TypeError('The file field is reserved')
  return {
    mimeTypes,
    async recognize(blob, { signal }) {
      signal.throwIfAborted()
      if (!mimeTypes.includes(blob.type.toLowerCase()) || blob.size === 0) {
        throw new MediaError('unsupported-format', 'Unsupported or empty media')
      }
      const allowed = await interruptible(() => authorizeUpload(blob, { endpoint: url, signal }), signal)
      if (allowed !== true) throw new MediaError('permission-denied', 'Media upload was not authorized')
      const form = new FormData()
      form.append('file', blob, filename(blob.type))
      for (const [key, value] of fields) form.append(key, value)
      signal.throwIfAborted()
      const response = await request(url, { method: 'POST', headers, body: form, signal, redirect: 'error', credentials: 'omit' })
      if (!response.ok) throw new Error(`Media request failed with HTTP ${response.status}`)
      let data: unknown
      try {
        data = await response.json()
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof SyntaxError)) throw error
        throw new MediaError('invalid-response', 'Media endpoint must return valid JSON')
      }
      signal.throwIfAborted()
      if (!data || typeof data !== 'object' || !('text' in data) || typeof data.text !== 'string') {
        throw new MediaError('invalid-response', 'Media endpoint must return JSON containing text')
      }
      return data.text
    },
  }
}

interface TextDetectorResult { readonly rawValue: string }
interface TextDetectorInstance { detect(image: ImageBitmap): Promise<readonly TextDetectorResult[]> }

/** Experimental, local browser OCR. Availability is checked on every call. */
export function createBrowserOcrBackend(): MediaBackend {
  return {
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    async recognize(blob, { signal }) {
      signal.throwIfAborted()
      const Detector = (globalThis as typeof globalThis & {
        TextDetector?: new () => TextDetectorInstance
      }).TextDetector
      if (!Detector || typeof globalThis.createImageBitmap !== 'function') {
        throw new MediaError('unavailable', 'This browser does not provide TextDetector and createImageBitmap')
      }
      const bitmap = await globalThis.createImageBitmap(blob)
      try {
        signal.throwIfAborted()
        const results = await new Detector().detect(bitmap)
        signal.throwIfAborted()
        return results.map(result => result.rawValue).join('\n')
      } finally {
        bitmap.close()
      }
    },
  }
}

export default mediaPlugin
