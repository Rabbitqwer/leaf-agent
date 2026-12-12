# 故障排查

本页按现象组织。每条都给出常见原因与验证方法；涉及 Android 的命令假设已连接设备并开启 USB 调试。

## 安装与工作区

### 签名冲突，无法覆盖安装

旧版与新包的签名不同。不要直接卸载旧应用（会清空应用存储工作区）。先导出笔记或复制设备存储工作区，再决定是否卸载。设备存储（SAF）中的 `.md` 文件在卸载后仍然保留。

### 「URI is outside the granted folders」

SAF 桥接在子项/删除操作中读到了错误的 `parentUri`。升级到当前版本已修复；若仍出现，撤销该文件夹授权后重新选择工作区。

### 新建笔记提示「原笔记不存在」

部分 Android 文件提供方会为 `text/plain` 自动追加扩展名（`无标题.md` → `无标题.md.txt`）。当前版本会立即重命名并记录实际文件名；旧版遗留的 `*.md.txt`、`*.md (1).txt` 会被识别，打开并保存一次即可恢复为 `.md`。

### 设备存储工作区打不开

1. 确认所选文件夹仍可写；
2. 检查系统是否撤销了授权（重新选择文件夹）；
3. 若文件夹被其他程序移动或删除，重新创建工作区；
4. 应用存储工作区不受 SAF 影响，可临时切换验证。

## 编辑器与预览

### 语音不显示或只看到 `<audio>` 标签

- 确认正文包含 `<audio controls src="data:audio/…;base64,…"></audio>`；当前版本容忍属性顺序与 `preload` 等额外属性。
- 如果录音结束提示「没有录到声音」，检查麦克风权限与系统录音限制。
- 语音以 base64 内嵌，文件过大时加载会变慢；单段录音上限 5 分钟。

### 图片被文字格式一起加粗/着色/居中

当前版本在计算格式范围时会跳过 `<img>`、`<audio>` 与复选框等原子组件；若仍复现，确认不是用拖拽把图片包含进了选区。选中段落时，应用只包裹文字部分。

### 编辑区能显示，预览丢失格式

- 预览只允许工具栏写入的样式：`color`、`background-color`（`#rgb`/`#rrggbb`/`#rrggbbaa`）、`text-align`、`display:block`；其它 CSS 会被净化。
- 手写 HTML 中未知标签会被移除；请使用 `strong/em/del/code/h1-h3/ul/ol/li/blockquote/span/mark/img/audio/input`。
- 预览会在 HTML 块前后补空行；块内手写 Markdown 不会被解析，这是 Markdown 规则，不是应用限制。

### 单行回车在预览中消失

预览对段落、列表项、引用、标题与 span 使用 `white-space: pre-wrap`。如果仍看不到换行，检查正文是否被其他程序改写为空格。

### 自动保存失败

出现「重试保存」时：

1. 检查工作区授权是否被撤销；
2. 确认存储空间充足；
3. 设备存储文件夹被其他程序占用时，稍后重试或另存到应用存储；
4. 复制正文到剪贴板，防止丢失。

## 系统返回与动画

### 在设置/图片页按返回直接退出

当前版本通过原生桥接调用 `window.__leafBack()`：先逐级关闭弹层、设置子页、侧边栏与分页，只有首页返回才退出。若仍直接退出：

1. 确认安装的是 1.0.0 或更新版本；
2. 用 `adb shell dumpsys activity activities | grep topResumedActivity` 确认前台是 `com.leaf.agent`；
3. WebView 尚未加载完成时按返回会走系统默认行为，属预期。

### 返回动画没有播放

系统启用「减弱动态效果」时会跳过动画。设置页与首页之间是整页推入/退出（320/280ms），子页之间是 20px 方向过渡（200ms）；如果看到的是旧版整页淡入，说明安装包不是当前构建。

## 插件

### 安装提示找不到 `plugin.json`

压缩了整个仓库或 `src/` 目录。让清单位于 zip 根目录或唯一顶层文件夹，且整个包只能有一个清单。

### 启用时报 `Failed to resolve module specifier`

入口不是单文件：包含 `import './x.js'`、`import 'cordis'` 或裸包导入。用 esbuild 等工具打包：

```sh
pnpm exec esbuild src/plugin.ts --bundle --format=esm --platform=browser \
  --target=es2020 --minify --outfile=plugin/index.js
```

### 开关已启用但没有效果

- 插件声明了 `inject`，但宿主没有加载对应服务。确认提供方已启用；或改为惰性读取并给出可读错误。
- 第三方入口不能 `import react`、`cordis` 或宿主包；运行时能力必须从传入的 `ctx` 获取。
- 设置值类型不匹配：`select` 是字符串、`number` 是数字、`boolean` 是布尔值。

### 安装被拒绝：包过大

插件包上限 1.5 MB；解压后单文件 4 MB、总计 8 MB。移除 `node_modules/`、源码、source map 与锁文件，只保留清单、入口与必要资源。

### 卸载后仍有元素或定时器

插件没有把副作用收进 `ctx.effect()` 的清理函数。DOM、监听器、计时器、网络请求都应在清理函数中释放。

### 设置保存后不生效

宿主会重启运行中的插件；如果插件缓存了旧的 `config` 或没有读取第二个参数，界面不会更新。在入口顶部读取并收敛类型。

## AI 网关

### 状态一直是「已停用」

打开网关顶部开关。只有状态为「运行中」时，`ctx.aiGateway` 与 `ctx.ai` 才会提供。

### 模型列表为空

- 服务不支持 `/models`：在服务里填写「手动模型」，每行一个；Azure 填 deployment 名；
- 网络/密钥错误：点「测试并获取模型」查看 HTTP 状态；
- Gemini 会过滤不支持 `generateContent` 的模型；
- Anthropic/Gemini 分页最多跟随 5 页。

### `ERR_CLEARTEXT_NOT_PERMITTED`

Android WebView 阻止明文 HTTP。把服务放到 HTTPS 反向代理后面，或使用手机可访问的 HTTPS 地址；本机 loopback 与私有网段在网关层允许，但系统 WebView 仍可能拦截。

### 请求发送到了哪里

只有用户点击「测试连接」或向助手发出指令时才会请求。请求直接发往用户在网关中配置的服务商；错误信息只保留服务名与 HTTP 状态，不包含响应正文或密钥。`providers()` 从不返回密钥。

### Agent 一直不结束

默认最多 6 轮模型思考，可在插件设置中调整 1–30。轮次用完会做一次总结并停止。模型输出无法解析时，插件会提取最后一个可用决策；仍失败则显示友好错误，不执行任何笔记操作。

## Shizuku 与屏幕

### 显示「不可用」

Shizuku 未运行、版本低于 v13，或 Binder 断开。启动 Shizuku 服务后回到「设置 → Shizuku 授权」点「重新检查」。

### 显示「未授权」

在 Shizuku 管理器中给 Leaf Agent 授权；重装应用后授权绑定会变化，需要关闭再重新打开。设备重启后先启动 Shizuku。

### 快照为空或点击被拒绝

- 受保护窗口（银行、密码页）不返回节点；
- 快照一次使用后作废，最长 15 秒；界面变化会导致 `STALE_SNAPSHOT`；
- 宿主必须在前台，跨应用确认需要用户操作；
- 重试时重新抓取快照，不要复用旧坐标。

### 微信读不到控件

微信不向无障碍树暴露控件。开启应用内无障碍模式，或使用虚拟屏的 OCR 兜底；OCR 返回 `ocr-N` 节点，点击文字中心。

### 虚拟屏启动失败

- 需要已授权的 Shizuku；
- 悬浮窗需要 `SYSTEM_ALERT_WINDOW`，首次会跳转授权页；
- 部分设备限制虚拟显示或输入注入；查看返回码（`UNAVAILABLE`、`OVERLAY_PERMISSION` 等）。

### 主屏返回键被虚拟屏接收

Android 13 及更早版本按键按系统焦点路由，属系统限制；Android 14+ 会尝试让虚拟屏拥有独立焦点。

## 运动健康

### 步数一直是 0

1. 授予「身体活动」权限；
2. MIUI 对第三方屏蔽累计计步器：应用优先读取系统步数 Provider，系统通常每几分钟汇总一次，刚走的步数可能延迟；
3. 没有 Provider 时使用步伐检测，只在 App 进程存活期间累计；
4. 睡眠、心率、血氧没有数据源时显示 `--`，不会伪造。

## 收集诊断信息

```sh
adb devices -l
adb shell dumpsys package com.leaf.agent | grep -E "versionName|versionCode"
adb logcat -d | grep -i "leaf\|chromium\|capacitor" | tail -100
```

应用内的本地数据键（AI 服务、插件记录、工作区 id）见[数据格式参考](/guide/reference/data-format#本地存储键)。导出或分享前请移除密钥与个人信息。

如果问题与本节不符，请在报告中附上：应用版本、Android 版本与厂商、复现步骤、是否使用设备存储、相关插件版本，以及脱敏后的日志。
