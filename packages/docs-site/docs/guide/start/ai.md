# AI 网关

AI 网关把服务商、协议、地址与密钥集中在一处管理。AI 插件只选择服务与模型，不再各自填写地址。默认 App 内置网关，但需要手动启用。

## 支持的协议

| 协议 | 流式端点 | 模型发现 | 认证 |
| --- | --- | --- | --- |
| OpenAI Chat | `{base}/chat/completions` | `GET {base}/models` | `Authorization: Bearer` |
| OpenAI Responses | `{base}/responses` | `GET {base}/models` | `Authorization: Bearer` |
| Anthropic Messages | `{base}/messages` | `GET {base}/models` | `x-api-key`、`anthropic-version` |
| Gemini Native | `{base}/models/{model}:streamGenerateContent?alt=sse` | `GET {base}/models` | `x-goog-api-key` |
| Ollama | `{base}/api/chat`（NDJSON） | `GET {base}/api/tags` | 无，或 Bearer |
| Azure OpenAI | `{host}/openai/deployments/{model}/chat/completions?api-version=…` | 尝试 `{host}/openai/models` | `api-key` |

Bedrock Converse、Vertex 原生签名暂未内置，可通过兼容 OpenAI / Anthropic 协议的代理接入。Azure 的「模型」填 **deployment 名**，`apiVersion` 默认 `2024-10-21`。

<figure>
  <img src="/images/ai-flow.svg" alt="AI 请求路径：用户操作经插件调用 AI 网关，再发往用户配置的模型服务商" />
  <figcaption>网关只负责协议适配与模型发现；密钥保存在本机，请求直接发往用户配置的服务商，不经过 Leaf-Agent 的服务器。</figcaption>
</figure>

## 配置步骤

1. 设置 →「AI 网关」→「添加服务」。
2. 选择服务商预设，或手动填写：
   - **服务名称**：插件下拉列表里显示的名字；
   - **协议**：六种之一；
   - **服务地址**：OpenAI 兼容接口通常以 `/v1` 结尾；Gemini 用 `.../v1beta`；Ollama 用 `http://主机:11434`；
   - **API 密钥**：可留空，仅保存在本机；
   - **手动模型**：服务没有模型列表接口时，每行一个；Azure 填 deployment 名。
3. 保存后网关自动请求一次模型列表；失败时可点「测试并获取模型」重试，或手动填写模型。
4. 打开网关顶部开关，状态显示「运行中」后 `ctx.aiGateway` 与兼容的 `ctx.ai` 才会提供。
5. 在 AI 插件的设置里选择刚添加的服务与模型。

预设覆盖 OpenAI、Anthropic、Gemini、DeepSeek、Kimi、智谱、通义、千帆、混元、火山方舟、MiniMax、SiliconFlow、OpenRouter、Groq、xAI、Mistral、Together、Fireworks、Perplexity、NVIDIA NIM、Ollama、LM Studio、vLLM 与 Azure OpenAI。预设只填名称、协议与地址，密钥仍需自己填写，所有字段都可修改。

## 测试连接

在 AI 卡片或网关服务卡片上点「测试连接」，会发送一次固定提示词 `请只回复：OK`，显示模型返回或明确错误。只有手动点击时才会发起请求。

模型发现会按协议调用上表端点，去重并截断到 500 个；Anthropic 与 Gemini 跟随分页（最多 5 页），Gemini 过滤掉不支持 `generateContent` 的模型。为了真实检测连通性，「测试并获取模型」忽略缓存与手动列表，失败时保留原有缓存。

## AI 便利工具插件

`leaf-plugin-ai-tools-0.4.0.zip` 提供 `ctx.aiTools` 服务，并在侧边栏显示状态卡片：

- 状态可能是「等待 AI 网关」「需要服务」「需要模型」或「就绪」；
- 就绪时显示 `服务 <名称> · 模型 <模型>`；
- 齿轮里可改：显示状态卡片、卡片位置、AI 服务、默认模型、系统提示、单次输入上限；
- 插件不保存密钥，只把 `providerId` 交给网关。

## Leaf 助手（Agent）

`leaf-plugin-agent-0.1.0.zip` 使用同一网关执行多步任务：

- 设置使用动态下拉：`providerId` 来自 `ai-providers`，`model` 来自依赖它的 `ai-models`；
- 模型每次只输出一个 JSON：`{ "plan": [...] }` + 单个 `action`，批量 `{ "actions": [...] }`，或最终 `{ "final": "..." }`；
- 宿主按固定工具表执行动作，把 JSON 结果作为下一条 user 消息回传，直到 `final` 或达到配置的轮次（默认 6，可在插件设置中调整 1–30）；
- 每轮内可通过 `actions` 执行任意多个工具；轮次只限制模型思考次数；
- 工具覆盖笔记的列表、搜索、读取、新建、更新、删除、分类，物理屏快照/点击，以及虚拟屏的启动、应用列表、层级/OCR、点击、滑动与按键；
- 删除、覆盖正文与屏幕点击默认弹出确认；调用方没有提供确认回调时高风险工具直接拒绝；
- 模型只能使用 `ctx.storage.getNotes()` 列出的笔记 id，不能访问 `.leaf/index.json` 等内部文件。

### 虚拟屏

助手在任务需要时调用 `screen.virtualStart`，创建一块独立的虚拟屏（默认 720×1280 / 320dpi），不会镜像物理屏幕：

- 创建成功后自动弹出约 150dp 宽的悬浮窗，实时显示画面；
- 悬浮窗可拖动标题栏；轻点映射为虚拟屏点击，拖动映射为滑动；
- 「放大」切换大尺寸，「返回」定向注入 Back（不影响主屏），「关闭」只收起悬浮窗，「停止」停止虚拟屏并关闭悬浮窗；
- 启动后读取真实根任务再报告成功；目标应用没有真正进入虚拟屏时返回 `verified:false`，助手不会盲点；
- 微信等自绘应用的无障碍树可能为 0；此时改用本机 ML Kit OCR，把文字行作为 `ocr-N` 可点节点返回。

### 本机 OCR

- 识别在设备本地完成，使用 Google ML Kit 中文 + 拉丁模型；
- OCR 返回文字行与包围框，点击的是文字中心坐标；
- 识别出的文字会随工具结果发给所选模型；画面本身只在本机预览。

## 安全边界

- 服务地址必须是 `http:` 或 `https:`。明文 HTTP 只允许 `localhost`、`127.0.0.1`、`::1`、`10.0.2.2`、`10.0.0.0/8`、`192.168.0.0/16` 与 `172.16.0.0/12`；公网必须使用 HTTPS。
- 地址不能包含用户名、密码、查询参数或片段。
- API 密钥只保存在本机 `localStorage`（键 `leaf-agent:ai-gateway:v1`），不会上传到 Leaf-Agent 的服务器；它只随请求直接发给用户配置的服务商。`providers()` 永远不返回密钥。
- 请求禁用重定向、浏览器 Cookie 与环境凭据；错误消息只保留服务名与 HTTP 状态，不包含响应正文或密钥。
- 网关不重试、不在服务之间自动降级；失败应展示给用户。
- Android WebView 默认阻止明文 HTTP。局域网 Ollama 若只提供 `http://` 可能报 `ERR_CLEARTEXT_NOT_PERMITTED`，请改用 HTTPS 反向代理，或把服务放在手机可访问的 HTTPS 地址上。
- 插件与主程序共享 JS 环境，能直接读取工作区或本机存储；只安装可信插件。

插件侧的完整编程接口（`ctx.aiGateway`、`ctx.ai`、`AIGatewayService`、动态设置字段）见[AI 网关 API](/guide/capabilities/ai)。
