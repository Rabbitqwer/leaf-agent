const color = name => `rgb(var(--${name}) / <alpha-value>)`

module.exports = {
  content: { relative: true, files: ['./index.html', './src/**/*.{ts,tsx}'] },
  theme: { extend: {
    colors: Object.fromEntries(['background', 'foreground', 'card', 'muted', 'muted-foreground', 'primary', 'primary-foreground', 'border'].map(name => [name, color(name)])),
    borderRadius: { theme: 'var(--radius)' },
  } },
}
