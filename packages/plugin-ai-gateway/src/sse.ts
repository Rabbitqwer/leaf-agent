const MAX_FRAME = 1024 * 1024

export interface SseFrame {
  readonly event?: string
  readonly data: string
}

/** Minimal SSE reader shared by all streaming adapters. */
export async function* readSse(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<SseFrame> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  signal.addEventListener('abort', close, { once: true })
  let pending = ''
  let event = ''
  let data: string[] = []
  let size = 0
  let skipLF = false

  const dispatch = (): SseFrame | undefined => {
    if (!data.length) { event = ''; return undefined }
    const frame = { ...(event ? { event } : {}), data: data.join('\n') }
    event = ''
    data = []
    size = 0
    return frame
  }

  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      let text = decoder.decode(value, { stream: !done })
      if (skipLF && text) {
        if (text.startsWith('\n')) text = text.slice(1)
        skipLF = false
      }
      let start = 0
      for (const match of text.matchAll(/\r\n|\r|\n/g)) {
        const line = pending + text.slice(start, match.index)
        pending = ''
        start = match.index + match[0].length
        if (start === text.length && match[0] === '\r') skipLF = true
        if (line.length > MAX_FRAME) throw new Error('SSE line too long')
        if (line === '') {
          const frame = dispatch()
          if (frame) yield frame
        } else if (line.startsWith(':')) {
          // heartbeat / comment
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          const valueText = line.slice(5).replace(/^ /, '')
          size += valueText.length + 1
          if (size > MAX_FRAME) throw new Error('SSE event too long')
          data.push(valueText)
        }
      }
      pending += text.slice(start)
      if (pending.length > MAX_FRAME) throw new Error('SSE line too long')
      if (done) {
        if (pending) {
          if (pending.startsWith('data:')) data.push(pending.slice(5).replace(/^ /, ''))
          pending = ''
        }
        const frame = dispatch()
        if (frame) yield frame
        return
      }
    }
  } catch {
    signal.throwIfAborted()
    throw new Error('AI stream failed or was interrupted')
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}

/** NDJSON / line-oriented stream used by Ollama. */
export async function* readLines(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  signal.addEventListener('abort', close, { once: true })
  let pending = ''
  let pendingCR = false
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      let text = decoder.decode(value, { stream: !done })
      if (pendingCR) {
        pending += '\n'
        pendingCR = false
        if (text.startsWith('\n')) text = text.slice(1)
      }
      text = text.replace(/\r\n/g, '\n')
      if (text.endsWith('\r')) {
        pendingCR = true
        text = text.slice(0, -1)
      }
      pending += text.replace(/\r/g, '\n')
      let index = pending.indexOf('\n')
      while (index >= 0) {
        const line = pending.slice(0, index).trim()
        pending = pending.slice(index + 1)
        if (line) {
          if (line.length > MAX_FRAME) throw new Error('AI line too long')
          yield line
        }
        index = pending.indexOf('\n')
      }
      if (pending.length > MAX_FRAME) throw new Error('AI line too long')
      if (done) {
        if (pendingCR) { pending += '\n'; pendingCR = false }
        const line = pending.trim()
        if (line) yield line
        return
      }
    }
  } catch {
    signal.throwIfAborted()
    throw new Error('AI stream failed or was interrupted')
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}
