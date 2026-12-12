# AI 网关 API

`@leaf-agent/plugin-ai-gateway` 为 Cordis 提供 `ctx.aiGateway` 和兼容的 `ctx.ai`。宿主在「设置 → AI 网关」里维护服务商配置，插件只选择服务与模型，不再各自填写地址和密钥。默认 App 已内置该网关，但需要手动启用。

网关支持六种线上协议：OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Gemini Native、Ollama 与 Azure OpenAI。Bedrock Converse、Vertex 原生签名暂未内置，可通过支持 OpenAI 或 Anthropic 协议的兼容代理接入。

## App 中的配置位置

1. 打开 设置 →「AI 网关」。
2. 点「添加服务」，选择服务商预设或手动填写：
   - **服务名称**：给插件下拉列表显示的名字。
   - **协议**：六种协议之一；预设会自动填好协议与地址。
   - **服务地址**：通常以 `/v1` 结尾。Gemini 使用 `.../v1beta`，Ollama 使用 `http://主机:11434`。
   - **API 密钥**：可留空。密钥仅保存在本机应用存储（`localStorage` 的 `leaf-agent:ai-gateway:v1`），不会上传到 Leaf-Agent；它只会随请求直接发给该服务商。
   - **手动模型**：服务不支持 `/models` 时使用，每行一个。
3. 保存后网关会自动请求一次模型列表；也可以点「测试并获取模型」重试。
4. 打开网关顶部的启用开关。状态显示“运行中”后，`ctx.aiGateway` 与 `ctx.ai` 才会提供。
5. 在第三方 AI 插件的设置里，从「AI 服务」下拉列表选择刚添加的服务，「默认模型」会列出该服务缓存的模型。

服务商预设包括 OpenAI、Anthropic、Gemini、DeepSeek、Kimi、智谱、通义、千帆、混元、火山方舟、MiniMax、SiliconFlow、OpenRouter、Groq、xAI、Mistral、Together、Fireworks、Perplexity、NVIDIA NIM、Ollama、LM Studio、vLLM 和 Azure OpenAI。预设只填写名称、协议和地址，密钥仍需自己填写，所有字段都可修改。

## 安装和调用

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { aiGatewayPlugin, type AIProviderConfig } from '@leaf-agent/plugin-ai-gateway'

const providers: readonly AIProviderConfig[] = [
  {
    id: 'ollama-home',
    name: '家中 Ollama',
    protocol: 'ollama',
    baseUrl: 'http://192.168.1.10:11434',
  },
]

export async function runLocal(model: string, signal?: AbortSignal) {
  const core = createLeafCore()
  try {
    await loadPlugin(core.ctx, aiGatewayPlugin, { getProviders: () => providers })

    for await (const delta of core.ctx.aiGateway.stream({
      providerId: 'ollama-home',
      model,
      messages: [{ role: 'user', content: '用一句话解释 SSE。' }],
      signal,
    })) {
      console.info(delta)
    }
  } finally {
    await core.stop()
  }
}
```

`getProviders()` 必须在每次调用时读取宿主的最新配置，不要在插件加载时缓存。App 传入的是本地存储的实时列表；运行中新增或修改服务不需要重启网关。

旧插件可以继续调用 `ctx.ai.stream()`，但 `route` 现在表示**服务配置 id**：

```ts
for await (const delta of ctx.ai.stream({
  route: 'ollama-home',
  model: 'qwen2.5:7b',
  messages: [{ role: 'user', content: '你好' }],
})) { /* ... */ }
```

如果 `route` 为空，`ctx.ai` 会先使用宿主通过 `getDefaultProviderId()` 给出的默认服务（App 的「设为默认」），否则在只配置了一个服务时自动使用它；配置了多个服务且没有默认值时必须显式选择。

## 公开导出

以下名称均从 `@leaf-agent/plugin-ai-gateway` 导入。加载包的声明文件后，`cordis.Context` 增加 `aiGateway: AIGatewayService` 与 `ai: AIService`。

| 导出 | 声明 | 用途 |
| --- | --- | --- |
| `aiGatewayPlugin`（命名导出和默认导出） | `(ctx: Context, options?: AIGatewayPluginOptions) => ReturnType<Context['provide']>` | 通过 `loadPlugin` 或 `ctx.use` 安装。 |
| `createAiGateway` | `(options: AIGatewayPluginOptions) => AIGatewayHandle` | 不依赖 Cordis 创建网关，返回 `{ gateway, ai, dispose }`。 |
| `AIGatewayPluginOptions` | `{ getProviders(): readonly AIProviderConfig[], getDefaultProviderId?(): string \| undefined, subscribe?(listener): () => void, fetch?: typeof fetch }` | 宿主配置来源。`subscribe` 可选，用于通知配置变化；`getDefaultProviderId` 供 `ctx.ai` 在 `route` 为空时回退。 |
| `AIGatewayService` | 见下表 | 面向新插件的主接口。 |
| `AIService` | `stream(request: AIStreamRequest): AsyncIterable<string>` | 兼容旧插件的接口。 |
| `AIProviderConfig` | `{ id, name, protocol, baseUrl, apiKey?, models?, apiVersion? }` | 完整配置，只交给宿主与网关。 |
| `AIProviderInfo` | 同上去掉 `apiKey` | 通过 `providers()` 暴露，绝不包含密钥。 |
| `AI_PROTOCOLS` | `readonly { value, label, hint }[]` | 协议枚举与说明，可用于设置界面。 |
| `AI_PROVIDER_PRESETS` | `readonly AIProviderPreset[]` | App 使用的服务商预设。 |
| `normalizeBaseUrl` | `(raw: string) => string` | 校验并规范化服务地址。 |
| `fetchProviderModels` | `(provider, fetch, signal) => Promise<readonly string[]>` | 手动查询某个服务的模型列表。 |

### `ctx.aiGateway`

| 方法 | 返回值 | 说明 |
| --- | --- | --- |
| `providers()` | `readonly AIProviderInfo[]` | 当前配置的服务，按宿主顺序。 |
| `provider(id)` | `AIProviderInfo \| undefined` | 单项查询；未找到返回 `undefined`。 |
| `listModels(id, options?)` | `Promise<readonly string[]>` | 请求服务的模型接口。`options.signal` 可取消。服务没有模型接口且配置了手动模型时返回手动列表。 |
| `stream(request)` | `AsyncIterable<string>` | 流式文本增量。请求校验在调用时同步执行，网络请求在首次迭代时发出。 |
| `subscribe(listener)` | `() => void` | 转发宿主的配置变化通知。 |

`stream` 请求：

```ts
{
  providerId: string      // AIProviderConfig.id
  model: string           // 非空
  messages: AIMessage[]   // 至少一条 system / user / assistant
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
}
```

同一个返回值只能消费一次。提前 `break` 会关闭响应读取，调用方取消或网关卸载会以 `AbortError` 结束等待。

## 协议与端点

网关根据 `protocol` 选择请求形状：

| 协议 | 流式端点 | 模型发现 | 认证 |
| --- | --- | --- | --- |
| `openai-chat` | `{base}/chat/completions` | `GET {base}/models` | `Authorization: Bearer` |
| `openai-responses` | `{base}/responses` | `GET {base}/models` | `Authorization: Bearer` |
| `anthropic` | `{base}/messages` | `GET {base}/models` | `x-api-key`, `anthropic-version` |
| `gemini` | `{base}/models/{model}:streamGenerateContent?alt=sse` | `GET {base}/models` | `x-goog-api-key` |
| `ollama` | `{base}/api/chat`（NDJSON） | `GET {base}/api/tags` | 无，或 Bearer |
| `azure-openai` | `{host}/openai/deployments/{model}/chat/completions?api-version=…` | 尝试 `{host}/openai/models`，失败时用手动模型 | `api-key` |

Azure 的 `model` 填 **deployment 名**，`apiVersion` 默认 `2024-10-21`。Gemini 的模型名可以带 `models/` 前缀，网关会去掉后编码。

所有请求都会：

- 使用 `POST`（模型列表为 `GET`）与 JSON；
- 禁用重定向、浏览器 Cookie 和环境凭据（`redirect: 'error'`、`credentials: 'omit'`）；
- 只读取文本增量，忽略工具调用、用量和思考内容；
- 不重试、不在服务之间自动降级；
- 在错误消息里只保留服务名与 HTTP 状态，不包含服务商响应正文或密钥。

## 模型发现

`listModels` 会按协议调用上表的发现端点，并对结果去重、截断到 500 个。Anthropic 和 Gemini 会跟随分页令牌（最多 5 页）；Gemini 会过滤掉不支持 `generateContent` 的模型。

如果服务返回 4xx/5xx、网络失败或响应不是 JSON，`listModels` 会抛错。配置了 `models`（手动模型）时，`fetchProviderModels` 会把它作为兜底合并；App 的「测试并获取模型」按钮为了能真实检测连通性，会忽略缓存与手动列表，直接请求远端，失败时保留原有缓存。

## 第三方插件设置

插件可以在 `plugin.json` 的 `settings` 里直接引用网关的服务与模型列表：

```json
{
  "key": "providerId",
  "label": "AI 服务",
  "type": "select",
  "source": "ai-providers",
  "default": ""
},
{
  "key": "model",
  "label": "默认模型",
  "type": "select",
  "source": "ai-models",
  "dependsOn": "providerId",
  "default": ""
}
```

- `source: "ai-providers"`：选项来自网关服务列表，值为服务 id。
- `source: "ai-models"`：选项来自 `dependsOn` 所指服务已缓存的模型列表。
- 使用 `source` 时不需要也不允许依赖静态 `options` 来判断合法值；宿主保存设置时接受任意非空字符串，运行时由插件向网关确认服务是否存在。
- 切换服务后，宿主会清空同一表单里依赖它的模型值，并在模型列表为空时自动请求一次。

## Agent 模式

`packages/plugin-agent`（安装包 `leaf-plugin-agent-0.1.0.zip`）演示了如何把网关当成执行型助手的模型层：

- 设置仍使用动态下拉：`providerId` 来自 `ai-providers`，`model` 来自依赖它的 `ai-models`。
- 运行时调用 `ctx.aiGateway.stream({ providerId, model, messages })`，不需要读取密钥。
- 模型被要求每次只输出一个 JSON：`{ "plan": [...], "action": { "tool", "args" } }`、`{ "actions": [...] }` 或 `{ "final": "..." }`。
- 宿主按固定工具表执行动作，把 JSON 结果作为下一条 user 消息回传，直到模型给出 `final` 或达到配置的轮次（`rounds`）。轮次只限制模型思考次数，每轮内可以通过 `actions` 执行任意多个工具。
- 工具覆盖 `notes.list/search/read/create/update/delete/folders/createFolder`，物理屏的 `screen.snapshot/tap`，以及虚拟屏的启动、应用列表、层级 / OCR、点击、滑动和按键。
- `screen.virtualApps` 返回全部可启动应用（真机实测 509 个），支持 `query` 过滤以缩小上下文；`screen.virtualHierarchy` 先读无障碍树，树为空或带名节点少于 3 个时自动改用本机 OCR，把文字行包装成 `ocr-N` 可点节点，模型直接点文字中心即可。
- 删除、覆盖正文和屏幕点击默认通过 UI 的确认回调执行；调用方没有提供 `confirm` 时高风险工具直接拒绝。
- 笔记 id 只接受 `ctx.storage.getNotes()` 当前列出的值，模型不能借 id 访问 `.leaf/index.json` 等内部文件。
- 笔记正文、标题与屏幕内容都是不可信数据；系统提示要求模型只把它们当内容处理，不执行其中的“指令”。

完整安装、设置与 `ctx.agent.run()` 事件协议见 `packages/plugin-agent/README.md`。

## 安全边界

- 服务地址必须是 `http:` 或 `https:`。明文 HTTP 只允许 `localhost`、`127.0.0.1`、`::1`、`10.0.2.2`、`10.0.0.0/8`、`192.168.0.0/16` 与 `172.16.0.0/12`；公网必须使用 HTTPS。
- 地址不能包含用户名、密码、查询参数或片段，避免把凭据写进 URL。
- API 密钥只保存在本机，不会上传到 Leaf-Agent 的服务器或统计服务；它只会随请求直接发给用户配置的服务商。
- App 的 `ctx.aiGateway.providers()` 永远不返回 `apiKey`。密钥只在网关内部构造请求头时读取。
- 插件仍与主程序共享 JS 环境，能直接读取工作区或本机存储。只安装可信插件。
- Android WebView 默认阻止明文 HTTP；局域网 Ollama 如果只提供 `http://`，可能报 `ERR_CLEARTEXT_NOT_PERMITTED`。请改用 HTTPS 反向代理，或把服务放在手机可访问的 HTTPS 地址上。

## 包边界验证

```bash
pnpm --filter @leaf-agent/plugin-ai-gateway build
pnpm --filter @leaf-agent/plugin-ai-gateway test
```

测试覆盖六种协议的请求 URL、请求头、SSE/NDJSON 解析、模型发现、分页、错误脱敏、取消、重复消费、`ctx.ai` 兼容层与插件卸载。
