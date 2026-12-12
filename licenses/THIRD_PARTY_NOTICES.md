# 第三方组件与许可

## 虚拟屏与读屏

虚拟屏、输入注入与读屏流程的部分实现移植自 Mika（https://github.com/wangzan101/Mika）。

- 版权：Copyright 2026 wangzan101
- 许可：Apache License 2.0（全文见同目录 `Mika-LICENSE`，NOTICE 见 `Mika-NOTICE`）

涉及文件：

- `packages/app/android/app/src/main/java/com/leaf/agent/VirtualScreenService.java`
- `packages/app/android/app/src/main/java/com/leaf/agent/VirtualScreenNativePlugin.java`
- `packages/app/android/app/src/main/java/com/leaf/agent/VirtualScreenOverlayService.java`
- `packages/plugin-agent/src/tools.ts`（虚拟屏 / OCR 工具流程）

按 Apache 2.0 的要求，使用、修改和再分发这些部分时需保留本说明、许可证与 NOTICE，并在修改过的文件中注明改动。

## 画面文字识别

识别使用 Google ML Kit Text Recognition（中文与拉丁模型，均在设备本地运行），模型由 Google Play 服务提供：

- `com.google.android.gms:play-services-mlkit-text-recognition:19.0.2`
- `com.google.android.gms:play-services-mlkit-text-recognition-chinese:16.0.2`
