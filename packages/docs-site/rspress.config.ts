import * as path from 'node:path';
import { defineConfig } from '@rspress/core';

export default defineConfig({
  root: path.join(__dirname, 'docs'),
  lang: 'zh',
  title: 'Leaf-Agent 文档',
  icon: '/leaf-agent-icon.svg',
  logo: {
    light: '/leaf-agent-logo-light.svg',
    dark: '/leaf-agent-logo-dark.svg',
  },
});
