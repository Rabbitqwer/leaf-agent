# 扩展管理 API

`@leaf-agent/plugin-extensions` 按[插件 API 契约](/guide/plugins/api)实现扩展生命周期。宿主负责选择 bundle、固定签名公钥，并维护一份受信任 Cordis 组件的目录。Cordis 在宿主的 JavaScript 环境中运行这些组件。只安装可信代码，并继续单独执行业务权限控制。

## 配置宿主

用户选择 bundle 时，宿主签发一个不透明字符串令牌，并把它与所选数据关联。`readBundle(reference, signal)` 通过宿主的选择存储解析该令牌。未知令牌必须拒绝，并响应中止信号。服务从不把令牌解释为 URL 或路径。

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { extensionsPlugin, type ExtensionsOptions } from '@leaf-agent/plugin-extensions'

export async function configureExtensions(options: ExtensionsOptions) {
  const { ctx, stop } = createLeafCore()
  const manager = loadPlugin(ctx, extensionsPlugin, options)
  await manager
  return { extensions: ctx.extensions, stop }
}
```

| 选项 | 值 |
|---|---|
| `pinnedPublicKey` | 宿主固定的 ECDSA P-256 公钥，DER 编码的 SPKI 字节 |
| `hostApiVersion` | 宿主支持的精确 `major.minor.patch` 版本 |
| `catalog` | 宿主随包提供的条目，把 `id`、`version`、`module`、`sha256` 绑定到预打包的 Cordis `component`。可选的 `privateServices` 数组列出组件在自己的 realm 内提供的 Cordis 服务。 |
| `readBundle` | 宿主函数，为已授权令牌返回 `Promise<{ manifest, signature, module }>`。三个值都是 `Uint8Array`。 |

## 签名与编目 bundle

1. 对**精确的产物字节**计算小写十六进制 SHA-256 摘要，并写入清单与目录。宿主发布流程必须把该摘要与对应的已打包组件关联。
2. 将清单 JSON 以 UTF-8 编码，并对这些精确字节使用 ECDSA P-256 + SHA-256 签名。提供 WebCrypto 生成的原始 64 字节 IEEE P1363 签名（`r || s`）。
3. 通过宿主的选择流程返回清单字节、签名与产物字节。管理器用固定公钥校验签名、验证兼容性，并要求目录条目精确匹配、产物摘要一致后才激活目录中的组件。它**永远不会求值** bundle 的产物字节。

清单包含五个字段。`id` 与 `module` 是小写标识符，使用字母、数字、点、下划线或短横线，并以字母或数字开头。`version` 与 `hostApi` 使用 `major.minor.patch`，不允许预发布标识或范围。`hostApi` 必须与 `hostApiVersion` 完全一致。

```json
{
  "id": "example.notes",
  "version": "1.2.0",
  "hostApi": "1.0.0",
  "module": "example.notes",
  "sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
}
```

示例摘要是三个字节 `abc` 的 SHA-256。每个实际部署的条目都应使用其真实产物的摘要。

## 管理已安装扩展

| 调用 | 行为 |
|---|---|
| `await ctx.extensions.install(bundleRef)` | 激活所选 bundle。已安装的 ID 会被拒绝。 |
| `await ctx.extensions.update(id, bundleRef)` | 要求 ID 已安装，且所选 bundle 使用同一 ID。在旧版本仍活跃时启动候选版本，候选激活后再等待旧版本销毁。 |
| `await ctx.extensions.uninstall(id)` | 等待已安装组件的 Cordis disposer。未知 ID 也会成功返回。 |

三个方法都返回 `Promise<void>`。管理器按扩展 ID 串行执行生命周期变更。签名、目录、摘要、兼容性与候选初始化失败时，操作被拒绝且不替换旧版本。Cordis 可能在 Fiber 仍等待必需服务时解析其 thenable；管理器会验证就绪状态并销毁待定候选，确保它在安装或更新被拒绝后不会启动。

每次激活拥有独立的 Fiber，并为目录声明的私有服务获得独立 realm。所有需要在不同版本间共存的注册，都应声明在 `privateServices` 中。用 `ctx.effect()` 承担可回滚的注册，并把异步初始化作为组件返回的初始化的一部分。候选版本对共享宿主服务的副作用在暂存期可能可见，失败时会被销毁。可信组件执行的不可逆操作不在生命周期回滚范围内。Cordis 通过日志报告 disposer 失败。

销毁管理器或停止内核会销毁子 Fiber，并向宿主的 bundle 读取发送中止信号。安装列表在管理器生命周期内保存在内存中。

## 安全边界

- 管理器不执行传入的 JS 字节；它只激活宿主目录中已打包、摘要匹配的组件。
- 签名公钥由宿主固定，用户选择与令牌不能改变信任根。
- 组件仍与宿主共享 Cordis 环境；扩展权限需要宿主与组件分别实现。
- 宿主应限制 bundle 大小、读取超时与变更频率，并把令牌视为一次选择结果，而不是长期凭据。
