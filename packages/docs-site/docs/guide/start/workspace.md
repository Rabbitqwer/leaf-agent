# 工作区与文件

工作区是笔记文件的根目录。Leaf-Agent 支持两种位置，两者使用同样的磁盘格式。

## 应用存储与设备存储

| | 应用存储 | 设备存储（SAF） |
| --- | --- | --- |
| 路径 | 应用私有目录，其他应用无法访问 | 用户在系统选择器里选定的文件夹 |
| 访问方式 | 直接读写 | Android Storage Access Framework，持有持久化 URI 授权 |
| 备份/同步 | 依赖系统备份或应用导出 | 可交给文件管理器、网盘或 Git 工具 |
| 卸载应用 | 数据删除 | 选中的文件夹保留 |
| 授权撤销 | 不涉及 | 需要重新选择文件夹 |

设备存储的授权由系统记住，App 重启后直接打开。若系统清理了授权，应用会提示重新选择。选择只读目录或选择器不可用时，请改用应用存储。

> 部分 Android 文件提供方会忽略 MIME 类型，或以 `text/plain` 创建文件时追加扩展名（如请求 `无标题.md` 实际生成 `无标题.md.txt`）。应用在创建后会立即重命名为精确名称，并把实际名称交给存储层。旧版本留下的 `*.md.txt`、`*.md (1).txt` 仍会被识别为 Markdown，打开保存一次即可恢复为 `*.md`。

## 目录结构

```text
工作区/
├─ 无标题.md                 # 根目录笔记
├─ 工作/                     # 分类 = 子文件夹
│  ├─ 周报.md
│  └─ 会议记录.md
└─ .leaf/
   ├─ index.json            # 收藏与创建时间
   └─ history/
      └─ e5b7...2d/         # 笔记 id 的 UTF-8 十六进制编码
         ├─ 1797048000000-0
         └─ 1797048060000-1
```

- **笔记 id**：根目录笔记为文件名（含 `.md`），子文件夹笔记为 `分类/文件名`。例如 `工作/周报.md`。
- **分类**：顶层子文件夹即分类；`.leaf` 与保留名称「全部」「喜欢」不作为分类。
- **元数据**：`.leaf/index.json` 只保存 `createdAt` 与 `favorite`。文件格式为 `{ "version": 1, "notes": { "<id>": { "createdAt": "...", "favorite": false } } }`；丢失该文件不影响笔记正文，但收藏与创建时间会重置。
- **历史版本**：每次正文变更后，若距离上次快照超过 **60 秒**，会把旧正文保存为一个版本；每条笔记最多保留 **20 个**版本。恢复历史版本本身不会再次生成快照。
- **权限**：`.leaf` 是应用元数据目录，不建议手动编辑；笔记文件是普通 Markdown，可以自由编辑。

## 文件名规则

标题即文件名，保存时会做规范化：

- 去除 `\ / : * ? " < > |` 与控制字符，连续空白合并为一个空格；
- 去掉结尾的点和空格；
- 最多 80 个字符；空标题使用「无标题」；
- Windows 保留名（`CON`、`PRN`、`AUX`、`NUL`、`COM1`–`COM9`、`LPT1`–`LPT9`）会加上「笔记-」前缀；
- 分类名最多 60 个字符，不能为空，也不能使用「全部」「喜欢」。

重命名笔记会同步移动历史目录；删除笔记会删除对应历史版本与索引条目。

## 笔记内容格式

正文以 **HTML 富文本**保存，同时兼容手写 Markdown：

```html
<h2>本周计划</h2>
<p><strong>重点</strong>：完成插件联调。</p>
<ul><li>整理 API 文档</li><li>补充示例</li></ul>
<blockquote>周五前提交</blockquote>
<input type="checkbox" checked disabled> 已完成项
<p><span style="color:#e5484d">红色文字</span> 与 <mark style="background-color:#ffe58f">高亮</mark></p>
<img src="data:image/png;base64,..." alt="拍照">
<audio controls src="data:audio/webm;codecs=opus;base64,..."></audio>
```

应用写入的标签与属性是固定的一个子集：

| 用途 | 写法 |
| --- | --- |
| 行内格式 | `<strong>`、`<em>`、`<del>`、`<code>` |
| 标题 | `<h1>`、`<h2>`、`<h3>` |
| 列表 | `<ul><li>…</li></ul>`、`<ol><li>…</li></ol>` |
| 引用 | `<blockquote>…</blockquote>` |
| 颜色 / 底色 | `<span style="color:#rrggbb">`、`<mark style="background-color:#rrggbb">` |
| 对齐 | `<span style="display:block;text-align:left|center|right">` |
| 待办 | `<input type="checkbox" checked? disabled> ` |
| 图片 | `<img src="data:image/…;base64,…" alt="…">` |
| 语音 | `<audio controls src="data:audio/…;base64,…"></audio>` |

浏览器序列化可能在标签间保留换行；预览会把单行回车保留为换行，并在 HTML 块与后续 Markdown 之间补空行。旧版 Markdown（`**粗体**`、`## 标题`、`- [ ] 待办`、`![图](data:…)`）在编辑区按原文显示，在预览中按 Markdown 渲染。

## 外部编辑与冲突

- 在电脑上直接编辑 `.md` 文件是支持的；重新打开笔记即可读取最新内容。
- 应用没有文件级锁。若其他程序在编辑期间覆盖同一文件，以最后一次写入为准；应用不会合并冲突。
- 大文件（多 MB 的图片或录音）会让保存变慢；建议控制单条笔记的媒体数量。
- 修改文件名等同于重命名笔记；直接移动文件到其他子文件夹等同于改变分类。`.leaf/index.json` 中旧的 id 记录会失效，但不会影响笔记显示。

## 备份建议

1. 设备存储工作区：直接复制整个工作区文件夹，包含 `.leaf` 可保留收藏与历史版本。
2. 应用存储工作区：在应用内导出单条笔记，或使用系统备份；卸载应用会删除数据。
3. 历史版本位于 `.leaf/history/`，按笔记 id 编码；恢复时优先使用应用内的「历史版本」，不要手动覆盖正在编辑的文件。

相关接口见[插件 API · ctx.storage](/guide/plugins/api#笔记存储ctxstorage)与[数据格式参考](/guide/reference/data-format)。
