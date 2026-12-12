import type { LeafContext } from '@leaf-agent/core'

export function defaultTheme(ctx: LeafContext) {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.theme = 'default'
    style.textContent = `:root {
      --background: 217 221 226; --foreground: 38 45 52;
      --editor-background: 229 231 235;
      --filter-background: 224 227 231;
      --card: 255 255 255; --muted: 232 234 237;
      --muted-foreground: 84 91 99; --primary: 132 138 145;
      --primary-foreground: 255 255 255; --border: 222 225 229;
      --accent: 116 198 240; --accent-foreground: 23 42 56;
      --icon-tone-opacity: .38;
      --radius: 0.5rem;
    }`
    document.head.append(style)
    return () => style.remove()
  })
}
