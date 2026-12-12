interface ChatChunk {
  error?: unknown
  choices?: { delta?: { content?: unknown }; finish_reason?: unknown }[]
}

const MAX_FRAME_LENGTH = 1024 * 1024

export async function* readChatStream(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let closed = false
  const closeReader = () => {
    if (closed) return
    closed = true
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  signal.addEventListener('abort', closeReader, { once: true })
  let pending = ''
  let data: string[] = []
  let dataLength = 0
  let finished = false
  let skipLF = false

  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      let text = decoder.decode(value, { stream: !done })
      if (skipLF && text.length) {
        if (text.startsWith('\n')) text = text.slice(1)
        skipLF = false
      }
      let start = 0
      for (const ending of text.matchAll(/\r\n|\r|\n/g)) {
        const line = pending + text.slice(start, ending.index)
        pending = ''
        start = ending.index + ending[0].length
        if (start === text.length && ending[0] === '\r') skipLF = true
        if (line.length > MAX_FRAME_LENGTH) throw new Error('SSE line too long')
        if (line.startsWith('data:') || line === 'data') {
          const field = line.slice(5).replace(/^ /, '')
          dataLength += field.length + 1
          if (dataLength > MAX_FRAME_LENGTH) throw new Error('SSE event too long')
          data.push(field)
        } else if (line === '' && data.length) {
          const payload = data.join('\n')
          data = []
          dataLength = 0
          if (!payload) continue
          if (payload === '[DONE]') return
          const chunk: ChatChunk = JSON.parse(payload)
          if (!chunk || typeof chunk !== 'object' || 'error' in chunk || !Array.isArray(chunk.choices)) {
            throw new Error('Invalid chat completion chunk')
          }
          const choice = chunk.choices[0]
          if (typeof choice?.finish_reason === 'string' && choice.finish_reason) finished = true
          const content = choice?.delta?.content
          if (typeof content === 'string' && content) {
            yield content
            signal.throwIfAborted()
          }
        }
      }
      pending += text.slice(start)
      if (pending.length > MAX_FRAME_LENGTH) throw new Error('SSE line too long')
      if (done) {
        if (finished && !pending && data.length === 0) return
        throw new Error('Incomplete SSE stream')
      }
    }
  } catch {
    signal.throwIfAborted()
    throw new Error('AI SSE stream failed or was interrupted')
  } finally {
    signal.removeEventListener('abort', closeReader)
    closeReader()
  }
}
