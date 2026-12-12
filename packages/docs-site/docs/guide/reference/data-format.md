# 数据格式参考

本页汇总笔记文件、工作区元数据、插件清单与本地存储键的正式格式。字段名与运行时类型一一对应。

## Note 对象

`@leaf-agent/plugin-storage` 的 `Note` 是冻结的只读对象（存储契约）：

```ts
interface Note {
  readonly id: string          // 根目录为 "标题.md"；子文件夹为 "分类/标题.md"
  readonly title: string       // 文件名去掉 .md
  readonly content: string     // 正文；HTML 富文本或手写 Markdown
  readonly createdAt: string   // ISO 8601
  readonly updatedAt: string   // ISO 8601，来自文件修改时间
}
```

App 的工作区后端返回 `WorkspaceNote`，在契约之外补充两个只读字段：

```ts
interface WorkspaceNote extends Note {
  readonly folder: string      // 分类（子文件夹）名；根目录为空字符串
  readonly favorite: boolean   // 来自 .leaf/index.json
}
```

`createNote({ title, content })` 必须同时提供标题和正文字符串；`updateNote(id, { title?, content? })` 可只提供其中一项。`deleteNote(id)` 返回布尔值。

## 工作区元数据

`.leaf/index.json`：

```json
{
  "version": 1,
  "notes": {
    "周报.md": { "createdAt": "2026-12-12T08:00:00.000Z", "favorite": false },
    "工作/会议.md": { "createdAt": "2026-12-12T09:30:00.000Z", "favorite": true }
  }
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `version` | `1` | 当前只有版本 1。 |
| `notes` | `Record<string, { createdAt, favorite }>` | 键为笔记 id，与文件路径一致。 |

索引损坏或缺失时，笔记仍可读取；收藏与创建时间会重新生成。

## 历史版本

- 路径：`.leaf/history/<hex(id)>/<timestamp>-<sequence>`。
- `hex(id)` 是笔记 id 的 UTF-8 字节，每个字节写成两位小写十六进制。
- 文件内容是**修改前**的正文。
- 自动快照间隔为 60 秒，每条笔记最多 20 个版本；恢复历史不会生成新快照。
- 重命名与删除会同步移动或删除历史目录。

## 正文 HTML 子集

编辑器只写入以下标签；预览净化白名单以此为基准：

| 标签 / 属性 | 说明 |
| --- | --- |
| `<strong>` `<em>` `<del>` `<code>` | 行内格式；`b/i/s` 读取时映射为对应标签。 |
| `<h1>` `<h2>` `<h3>` | 标题。 |
| `<ul><li>` `<ol><li>` | 列表。 |
| `<blockquote>` | 引用。 |
| `<span style="color:#rrggbb">` | 文字颜色。 |
| `<mark style="background-color:#rrggbb">` | 文字底色。 |
| `<span style="display:block;text-align:…">` | 对齐块，取值为 `left` / `center` / `right`。 |
| `<input type="checkbox" checked? disabled>` | 待办。 |
| `<img src="data:image/…" alt="…">` | 图片（JPEG/PNG/WebP/GIF 的 base64 data URL）。 |
| `<audio controls src="data:audio/…;base64,…"></audio>` | 语音。 |

旧版 Markdown 的 `**`、`##`、`- [ ]`、`![alt](data:…)` 仍被读取；保存时会转换为 HTML。预览端允许的样式属性仅限上表三种，其它 CSS 会被忽略。

## 插件清单 `plugin.json`

```ts
interface PluginManifest {
  id: string            // ^[a-z0-9][a-z0-9._-]{0,63}$，第三方不能以 leaf. 开头
  name: string
  version: string
  category: string      // 界面 / 存储 / 工作区 / AI / 媒体 / 原生 / 扩展 / 工具 / 其他
  description: string
  main?: string         // 默认 index.js，必须是 .js / .mjs
  author?: string
  homepage?: string
  assets?: string[]     // 最多 64 项，相对清单路径
  settings?: SettingField[]   // 最多 24 项
}
```

### 设置字段

```ts
interface SettingField {
  key: string
  label: string
  type: 'text' | 'number' | 'boolean' | 'select'
  default: string | number | boolean
  description?: string
  placeholder?: string
  min?: number
  max?: number
  step?: number
  options?: { label: string; value: string }[]
  source?: 'ai-providers' | 'ai-models'
  dependsOn?: string
}
```

| 规则 | 说明 |
| --- | --- |
| `text` | 字符串。 |
| `number` | 数字；`min` / `max` / `step` 约束。 |
| `boolean` | 布尔值。 |
| `select` | 字符串；静态 `options` 或动态 `source` 二选一。 |
| `ai-providers` | 选项来自 AI 网关服务列表。 |
| `ai-models` | 选项来自 `dependsOn` 指向服务的模型缓存；切换服务会清空该值。 |

保存失败（键未知、类型不符、越界）会拒绝整次更新，不会部分写入。

## 本地存储键

| 键 | 内容 |
| --- | --- |
| `leaf-agent:workspace:current` | 当前工作区 id。 |
| `leaf-agent:ai-gateway:v1` | AI 网关服务、密钥、默认服务与模型缓存。 |
| `leaf-agent:plugins:installed:v2` | 第三方插件安装记录（清单、来源、启用状态）。 |
| `leaf-agent:plugins:package:v2:<id>` | 插件包内容与资源（base64）。 |
| `leaf-agent:plugins:builtins:v1` | 内置插件启用状态与设置值。 |
| `leaf-acme-consent:*` | 第三方原生适配器的用户授权记录。 |

AI 密钥以明文保存在 `localStorage`，只随请求发送给用户配置的服务商；rooted 设备或备份工具可能读取本机存储，敏感密钥请使用单独签发的 Key 并定期轮换。

## 导出格式

| 格式 | 内容 |
| --- | --- |
| Markdown | 标题 + 正文原文（HTML 与手写 Markdown 均保留）。 |
| PNG | 当前笔记渲染为一张长图。 |
| PDF | 当前笔记按 A4 分页渲染。 |

分享使用纯文本摘要；导出与分享只处理当前笔记，不读取其他文件。

## 示例：读取笔记

```ts
import type { Context } from 'cordis'
import type {} from '@leaf-agent/plugin-storage'

export function dumpTitlesPlugin(ctx: Context) {
  const storage = ctx.get('storage') ?? ctx.reflect.get('storage')
  if (!storage) throw new Error('storage 服务未加载')
  return (async () => {
    const notes = await storage.getNotes()
    console.info(notes.map(note => `${note.title} (${note.id})`))
  })()
}
```

插件应通过 `ctx.storage` 访问笔记，而不是直接读取 `.leaf` 或文件路径；存储后端更换时，服务契约保持不变。参见[插件 API · ctx.storage](/guide/plugins/api#笔记存储ctxstorage)。
