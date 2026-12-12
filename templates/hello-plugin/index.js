/**
 * 单包第三方插件示例。
 *
 * 在 App 的「设置 → 第三方插件」中安装 zip 包，安装后手动启用。
 * 插件通过 ctx.effect 注册资源，关闭或卸载时自动清理。
 */
export default async function (ctx, config = {}) {
  const greeting = typeof config.greeting === 'string' && config.greeting.trim()
    ? config.greeting
    : '示例插件已启用'
  const position = config.position === 'bottom' ? 'bottom:86px' : 'top:70px'
  const href = await ctx.plugins.assetUrl('com.example.hello', 'style.css')

  ctx.effect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    if (href) link.href = href

    const tip = document.createElement('div')
    tip.className = `leaf-hello-tip${config.bordered === true ? ' bordered' : ''}`
    tip.textContent = greeting
    tip.style.cssText = `position:fixed;left:50%;transform:translateX(-50%);z-index:90;${position};`

    document.head.append(link)
    document.body.append(tip)
    return () => {
      tip.remove()
      link.remove()
    }
  })
}
