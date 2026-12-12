import type { ReactNode } from 'react'
import {
  HomeBackground,
  HomeFeature,
  HomeFooter,
  HomeHero,
  HomeLayout as DefaultHomeLayout,
} from '@rspress/core/theme-original'

type LayoutProps = Record<string, unknown>

const STATS = [
  { value: '9', label: '个 ctx 服务' },
  { value: '21', label: '篇文档' },
  { value: '4.0.0-rc.15', label: 'Cordis 内核' },
  { value: '100%', label: '笔记保存在本机' },
]

const DOC_GROUPS = [
  { no: '01 / 上手', title: '使用指南', desc: '安装应用、建立工作区、写第一条笔记，再安装插件。', links: '快速开始 · 编辑器 · 插件管理', href: '/guide/start/getting-started' },
  { no: '02 / 扩展', title: '插件开发', desc: '服务注册、UI 插槽与可独立安装的插件包。', links: '开发指南 · API 契约 · 构建模板', href: '/guide/plugins/development' },
  { no: '03 / 接入', title: '能力接入', desc: 'AI 网关、媒体处理与 Android 原生桥接。', links: 'AI 网关 · 媒体 · 原生 API', href: '/guide/capabilities/ai' },
  { no: '04 / 查阅', title: 'API 参考', desc: 'ctx 服务、数据格式与平台版本。', links: 'API 总览 · 数据格式 · 排障', href: '/api/' },
]

export function HomeLayout(props: LayoutProps) {
  // llms.txt generation renders the home page as plain markdown.
  if (import.meta.env.SSG_MD) return <DefaultHomeLayout {...props} />

  return (
    <div className="leaf-home">
      <HomeBackground />
      <HomeHero />
      <HomeFeature />
      <Showcase />
      <PluginFirst />
      <Stats />
      <DocMap />
      <CallToAction />
      <HomeFooter />
    </div>
  )
}

function SectionHead(props: { eyebrow: string; title: string; text?: string }) {
  return (
    <header className="leaf-section-head">
      <span className="leaf-eyebrow">{props.eyebrow}</span>
      <h2>{props.title}</h2>
      {props.text ? <p>{props.text}</p> : null}
    </header>
  )
}

function Showcase() {
  return (
    <section className="leaf-section leaf-showcase">
      <SectionHead
        eyebrow="产品预览"
        title="记录、整理、回顾，都在一部手机里"
        text="列表和编辑器共用同一份本地文件：图片内嵌在正文里，待办直接勾选，离线也能完整打开。"
      />
      <div className="leaf-showcase-body">
        <figure className="leaf-phone leaf-phone-a">
          <img src="/images/screen-notes.png" alt="笔记列表：搜索框、示例笔记卡片、分类标签与新建按钮" loading="lazy" />
        </figure>
        <ul className="leaf-highlights">
          <li>
            <strong>富文本正文</strong>
            <span>标题、列表、引用、待办与颜色选中即改，保存为 HTML；预览同时渲染手写 Markdown。</span>
          </li>
          <li>
            <strong>待办与语音</strong>
            <span>清单直接勾选；录音最长 5 分钟，以 WebM/Opus 内嵌在笔记中播放。</span>
          </li>
          <li>
            <strong>预览与历史</strong>
            <span>一键预览排版结果；每 60 秒保存一个版本，最多保留 20 份，随时回退。</span>
          </li>
        </ul>
        <figure className="leaf-phone leaf-phone-b">
          <img src="/images/screen-editor.png" alt="编辑器：示例笔记的富文本正文、待办清单、引用、高亮与内嵌图片" loading="lazy" />
        </figure>
      </div>
    </section>
  )
}

function CodeLine(props: { children: ReactNode }) {
  return <div className="leaf-code-line">{props.children}</div>
}

function PluginFirst() {
  return (
    <section className="leaf-section leaf-plugin-split">
      <div className="leaf-copy">
        <span className="leaf-eyebrow">插件优先</span>
        <h2>宿主只负责调度，功能由插件交付</h2>
        <p className="leaf-lead">内置能力与第三方插件走同一个入口：安装只保存并校验包，启用后才创建插件作用域，停用即释放。</p>
        <ul className="leaf-plugin-points">
          <li><strong>统一入口</strong>：插件都是 <code>(ctx, config) =&gt; void</code>，用 <code>ctx.provide</code> 注册服务。</li>
          <li><strong>注册写在代码里</strong>：插槽与挂载点由插件自己声明，设置页只读展示占用情况。</li>
          <li><strong>生命周期可回收</strong>：停用或卸载时，<code>ctx.effect</code> 注册的清理函数自动执行。</li>
          <li><strong>数量不限</strong>：任何符合包格式的 zip 或公开 GitHub 目录都能安装，随包插件只是示例。</li>
        </ul>
        <div className="leaf-text-links">
          <a className="leaf-text-link" href="/guide/plugins/development">阅读插件开发指南 →</a>
          <a className="leaf-text-link" href="https://github.com/Rabbitqwer/leaf-agent">GitHub 仓库 →</a>
        </div>
      </div>
      <div className="leaf-code-card">
        <div className="leaf-code-head">
          <span className="leaf-code-dot" />
          <span className="leaf-code-dot" />
          <span className="leaf-code-dot" />
          <span className="leaf-code-name">plugins/search.ts</span>
        </div>
        <div className="leaf-code-body">
          <CodeLine><span className="tok-kw">import</span> type {'{'} Context {'}'} <span className="tok-kw">from</span> <span className="tok-str">'cordis'</span></CodeLine>
          <CodeLine>{' '}</CodeLine>
          <CodeLine><span className="tok-kw">export function</span> <span className="tok-fn">searchPlugin</span>(ctx: Context, config: {'{'} limit: number {'}'}) {'{'}</CodeLine>
          <CodeLine>{'  '}ctx.<span className="tok-fn">provide</span>(<span className="tok-str">'notesSearch'</span>, {'{'}</CodeLine>
          <CodeLine>{'    '}<span className="tok-kw">async</span> <span className="tok-fn">find</span>(query: string) {'{'}</CodeLine>
          <CodeLine>{'      '}<span className="tok-kw">const</span> notes = <span className="tok-kw">await</span> ctx.storage.<span className="tok-fn">list</span>()</CodeLine>
          <CodeLine>{'      '}<span className="tok-kw">return</span> notes</CodeLine>
          <CodeLine>{'        '}.<span className="tok-fn">filter</span>(note =&gt; note.title.<span className="tok-fn">includes</span>(query))</CodeLine>
          <CodeLine>{'        '}.<span className="tok-fn">slice</span>(0, config.limit)</CodeLine>
          <CodeLine>{'    '}{'}'},</CodeLine>
          <CodeLine>{'  '}{'}'})</CodeLine>
          <CodeLine>{' '}</CodeLine>
          <CodeLine>{'  '}ctx.ui.<span className="tok-fn">registerSlot</span>(<span className="tok-str">'home-top'</span>, () =&gt; &lt;SearchBar /&gt;)</CodeLine>
          <CodeLine>{'}'}</CodeLine>
        </div>
        <p className="leaf-code-note">停用插件时服务与界面一起消失，笔记文件不受影响。</p>
      </div>
    </section>
  )
}

function Stats() {
  return (
    <section className="leaf-stats" aria-label="项目数据">
      <div className="leaf-stats-inner">
        {STATS.map(stat => (
          <div className="leaf-stat" key={stat.label}>
            <strong>{stat.value}</strong>
            <span>{stat.label}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function DocMap() {
  return (
    <section className="leaf-section leaf-docs">
      <SectionHead eyebrow="文档导航" title="按阶段找到入口" text="第一次使用从「上手」开始；要扩展能力，直接跳到插件开发与 API 参考。" />
      <div className="leaf-docs-grid">
        {DOC_GROUPS.map(group => (
          <a className="leaf-doc-card" key={group.title} href={group.href}>
            <span className="leaf-doc-no">{group.no}</span>
            <strong>{group.title}</strong>
            <p>{group.desc}</p>
            <span className="leaf-doc-links">{group.links}</span>
          </a>
        ))}
      </div>
    </section>
  )
}

function CallToAction() {
  return (
    <section className="leaf-cta-wrap">
      <div className="leaf-cta">
        <h2>从第一条笔记开始</h2>
        <p>调试 APK 约 5.4 MB，支持 Android 7.0 及以上。笔记保存在本机，随时可以导出为图片、PDF 或 Markdown。</p>
        <div className="leaf-cta-actions">
          <a className="leaf-btn leaf-btn-solid" href="/guide/start/getting-started">快速开始</a>
          <a className="leaf-btn leaf-btn-ghost" href="/guide/start/plugins">安装插件</a>
          <a className="leaf-btn leaf-btn-ghost" href="https://github.com/Rabbitqwer/leaf-agent">GitHub 仓库</a>
        </div>
      </div>
    </section>
  )
}
