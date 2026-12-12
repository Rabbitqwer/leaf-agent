# 媒体插件 API

`@leaf-agent/plugin-media` 通过 `ctx.media` 提供图片 OCR 和已录制音频转写。宿主必须配置后端；默认不读取文件、不请求摄像头或麦克风权限，也不上传媒体。调用前请确认下表中的平台条件。

| 后端 | 平台条件 | 数据去向 |
|---|---|---|
| `createBrowserOcrBackend()` | 浏览器须实际支持实验性的 `TextDetector` 和 `createImageBitmap`。不能假定 Chrome、Android WebView 或其他浏览器版本具备此能力。 | 本地 OCR；无网络回退。 |
| `createHttpMediaBackend(options)` | 须有支持 multipart `file` 和 JSON `{ "text": string }` 的 OCR 或转写服务。浏览器中该服务还需允许宿主来源的 CORS 请求。Android WebView 另受网络安全配置约束。 | 每次请求由宿主授权后，才将原件发送到所配置的地址。 |
| 自定义 `MediaBackend` | 由宿主接入，例如使用 Android 原生 OCR 或端侧语音模型。此包不附带 Kotlin 桥接或识别模型。 | 由宿主实现，未经明确授权不得上传。 |

## 从用户选择的图片识别文字

下面的浏览器例子需要页面包含 `<input id="image" type="file" accept="image/png,image/jpeg,image/webp">`。文件由用户选择，宿主用随机 ID 登记，不把文件名或原生路径公开给消费插件。

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { createBrowserOcrBackend, MediaError, mediaPlugin } from '@leaf-agent/plugin-media'

const input = document.querySelector<HTMLInputElement>('#image')
if (!input) throw new Error('缺少图片选择器')
const core = createLeafCore()
const selected = new Map<string, File>()
await loadPlugin(core.ctx, mediaPlugin, {
  async resolve({ id }, { signal }) {
    signal.throwIfAborted()
    const file = selected.get(id)
    if (!file) throw new MediaError('invalid-ref', '媒体未选择或访问已撤销')
    return file
  },
  ocr: createBrowserOcrBackend(),
})

let active: AbortController | undefined
input.addEventListener('change', async () => {
  active?.abort()
  const file = input.files?.[0]
  if (!file) return
  const controller = new AbortController()
  active = controller
  const ref = { id: crypto.randomUUID() }
  selected.set(ref.id, file)
  try {
    console.info(await core.ctx.media.ocr(ref, { signal: controller.signal }))
  } catch (error) {
    if (!controller.signal.aborted) console.error(error)
  } finally {
    selected.delete(ref.id)
  }
})
```

供其他插件消费时，声明 `consumer.inject = ['media']`，并仅使用宿主交付的句柄。上例的 `Map` 不是同一 JS 环境中不可信插件之间的安全沙箱；生产宿主应管理每个选择的有效期和访问范围。Android `content://` URI 由宿主适配器使用已授予的读取权限解析，媒体服务不会自行打开 URI。此包也不会为保存的音频请求麦克风权限；浏览器的 Web Speech API 不能当作跨平台的音频文件转写接口。

## 配置录音转写

将 `transcription: createHttpMediaBackend({...})` 添加到媒体插件配置中，使用同一个已选媒体解析器登记录音。给后端提供可信 `endpoint`、`mimeTypes`、按 MIME 返回正确扩展名的 `filename`、必要的 `headers` 和 `fields`，以及查询用户上传授权的 `authorizeUpload(blob, { endpoint, signal })`。例如，兼容 OpenAI 的端点通常要求 `fields: { model: 'whisper-1' }`；`audio/wav` 对应的文件名可为 `recording.wav`。凭据由宿主在运行时提供，不能硬编码到应用资源或持久化到普通笔记存储。

后端仅在 `authorizeUpload` 返回 `true` 后发起请求，拒绝重定向，不附带环境凭据。它要求 HTTPS（本机 loopback 可用 HTTP）；`file` 字段保留，`Content-Type` 由 `FormData` 自动生成。相同适配器也可作为 OCR 后端，前提是所选服务接受该图像格式并返回同样的 JSON。调用 `await ctx.media.transcribe(audioRef, { signal })` 获取整段文本，而不是增量流。

## 结果、取消和失败

- `MediaRef` 的运行时形状是 `{ id: string }`。服务不将 ID 当作路径或 URL。宿主的 `resolve(ref, { signal })` 必须拒绝伪造、未知、权限撤回或已过期的句柄，并返回非空 `Blob`。
- `MediaBackend` 声明支持的 `mimeTypes`（小写，不含额外参数）和 `recognize(blob, { signal }): Promise<string>`。服务在识别前检查 MIME；原始字节是否能解码仍由引擎验证。成功返回文本；没有识别到文字时可以返回空字符串。
- `MediaError.code` 包括 `unavailable`、`invalid-ref`、`unsupported-format`、`permission-denied`、`invalid-response` 和 `disposed`。宿主解析、浏览器解码及 HTTP 错误向调用者传播，不重试，也不切换到另一个后端。
- 调用者取消后，解析器和后端收到取消信号，调用以取消原因拒绝。卸载提供者会停止等待未完成操作、通知后端取消并移除 `ctx.media`。不支持取消的浏览器识别可能继续到完成；HTTP 已发出的数据也无法撤回。后端必须响应信号并释放自己持有的资源。

## 验证

从工作区运行 `pnpm --filter @leaf-agent/plugin-media build` 和 `pnpm --filter @leaf-agent/plugin-media test`。测试覆盖 Cordis 注入、句柄和 MIME 校验、取消、卸载、浏览器缺失能力及位图回收；本地回环服务器验证 multipart 上传、授权拒绝、响应失败和禁止重定向。测试不访问外部识别服务，也不验证模型精度。发布 Android 接入前，需要在目标 WebView/真机上使用实际照片和录音验证文件读取权限、识别结果和取消行为。

另见[插件 API 契约](/guide/plugins/api)。
