import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Capacitor } from '@capacitor/core'
import { Keyboard } from '@capacitor/keyboard'
import {
  BrushIcon, ChecklistIcon, CheckIcon, ChevronLeftIcon, CloseIcon, EraserIcon, ImageIcon, MicIcon,
  TextStyleIcon, TrashIcon, UndoIcon,
} from './icons.js'
import type { TextAlign, TextStyleKind } from './editor-text.js'

/** Keyboard open/closed, driven by Capacitor's WindowInsets listener with a visualViewport fallback. */
export function useKeyboardOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const handles: Promise<{ remove: () => void | Promise<void> }>[] = []
    if (Capacitor.isNativePlatform()) {
      handles.push(Keyboard.addListener('keyboardWillShow', () => setOpen(true)))
      handles.push(Keyboard.addListener('keyboardDidShow', () => setOpen(true)))
      handles.push(Keyboard.addListener('keyboardWillHide', () => setOpen(false)))
      handles.push(Keyboard.addListener('keyboardDidHide', () => setOpen(false)))
    }
    const viewport = window.visualViewport
    let baseline = Math.max(window.innerHeight, viewport?.height ?? 0)
    const update = () => {
      const height = Math.min(window.innerHeight, viewport?.height ?? window.innerHeight)
      const covered = baseline - height - (viewport?.offsetTop ?? 0)
      if (covered > 120) {
        setOpen(true)
      } else {
        setOpen(false)
        baseline = Math.max(window.innerHeight, viewport?.height ?? 0)
      }
    }
    viewport?.addEventListener('resize', update)
    viewport?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      viewport?.removeEventListener('resize', update)
      viewport?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      for (const handle of handles) void handle.then(item => item.remove()).catch(() => {})
    }
  }, [])
  return open
}

/** Downscale a photo or screenshot so a note stays a reasonable size. */
export function imageFileToDataUrl(file: File, maxSide = 1400, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
      const width = Math.max(1, Math.round(image.width * scale))
      const height = Math.max(1, Math.round(image.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) { reject(new Error('无法处理图片')); return }
      context.fillStyle = '#fffdf8'
      context.fillRect(0, 0, width, height)
      context.drawImage(image, 0, 0, width, height)
      resolve(canvas.toDataURL('image/jpeg', quality))
    }
    image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('无法读取图片')) }
    image.src = objectUrl
  })
}

export type FormatKind = 'bold' | 'italic' | 'strike' | 'code' | 'heading' | 'bullet' | 'ordered' | 'quote'

const FORMATS: { kind: FormatKind; label: string; sample: ReactNode; title: string }[] = [
  { kind: 'bold', label: 'B', sample: <strong>B</strong>, title: '加粗' },
  { kind: 'italic', label: 'I', sample: <em>I</em>, title: '斜体' },
  { kind: 'strike', label: 'S', sample: <s>S</s>, title: '删除线' },
  { kind: 'heading', label: 'H', sample: <strong>H</strong>, title: '标题' },
  { kind: 'bullet', label: '•', sample: <span>•</span>, title: '无序列表' },
  { kind: 'ordered', label: '1.', sample: <span>1.</span>, title: '有序列表' },
  { kind: 'quote', label: '❝', sample: <span>❝</span>, title: '引用' },
  { kind: 'code', label: '<>', sample: <span>{'<>'}</span>, title: '行内代码' },
]

const TEXT_COLORS: { value: string | null; label: string }[] = [
  { value: null, label: '默认颜色' },
  { value: '#1f2937', label: '墨黑' },
  { value: '#e5484d', label: '红色' },
  { value: '#f76b15', label: '橙色' },
  { value: '#b8860b', label: '金色' },
  { value: '#2f9e44', label: '绿色' },
  { value: '#3578a5', label: '蓝色' },
  { value: '#7950f2', label: '紫色' },
  { value: '#d6336c', label: '玫红' },
]

const HIGHLIGHTS: { value: string | null; label: string }[] = [
  { value: null, label: '清除底色' },
  { value: '#ffe58f', label: '黄色底' },
  { value: '#ffc9c9', label: '粉色底' },
  { value: '#ffd8a8', label: '橙色底' },
  { value: '#d3f9d8', label: '绿色底' },
  { value: '#d0ebff', label: '蓝色底' },
  { value: '#e5dbff', label: '紫色底' },
  { value: '#f1f3f5', label: '灰色底' },
]

const ALIGNS: { value: TextAlign; label: string }[] = [
  { value: 'left', label: '居左' },
  { value: 'center', label: '居中' },
  { value: 'right', label: '居右' },
]

function AlignGlyph({ align }: { align: TextAlign }) {
  const widths = [15, 10, 13]
  const x = align === 'left' ? 4.5 : align === 'right' ? 19.5 : 12
  return <svg viewBox="0 0 24 24" className="align-glyph" aria-hidden="true">
    {widths.map((width, index) => <rect key={index} fill="currentColor" x={align === 'center' ? x - width / 2 : x - (align === 'right' ? width : 0)}
      y={6 + index * 5} width={width} height={2.2} rx={1.1} />)}
  </svg>
}

function DockButton({ icon, label, onClick, active = false, listening = false }: {
  icon: ReactNode; label: string; onClick: () => void; active?: boolean; listening?: boolean
}) {
  return <button type="button" className={`dock-button${active ? ' active' : ''}${listening ? ' listening' : ''}`} tabIndex={-1}
    aria-pressed={listening || undefined}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>
    {icon}<span>{label}</span>
  </button>
}

function Swatch({ color, label, onPick }: { color: string | null; label: string; onPick: () => void }) {
  return <button type="button" tabIndex={-1} className={`dock-swatch${color ? '' : ' clear'}`} aria-label={label} title={label}
    onMouseDown={event => event.preventDefault()} onClick={onPick}
    style={color ? { background: color } : undefined} />
}

export function EditorDock({ visible, panel, imageMenu, voiceBusy, onPanel, onVoice, onImage, onDraw, onTodo, onFormat, onColor, onHighlight, onAlign }: {
  visible: boolean
  panel: 'text' | null
  imageMenu: boolean
  voiceBusy: boolean
  onPanel: (panel: 'text' | null) => void
  onVoice: () => void
  onImage: () => void
  onDraw: () => void
  onTodo: () => void
  onFormat: (kind: FormatKind) => void
  onColor: (value: string | null) => void
  onHighlight: (value: string | null) => void
  onAlign: (value: TextAlign) => void
}) {
  return <div className={`editor-dock${visible ? ' visible' : ''}${panel ? ' panel-open' : ''}`} aria-hidden={!visible}>
    <div className="dock-stage">
      <div className={`dock-main${panel ? ' tucked' : ''}`}>
        <DockButton icon={<MicIcon size={22} />} label={voiceBusy ? '录制中' : '语音'} onClick={onVoice} listening={voiceBusy} />
        <DockButton icon={<ImageIcon size={22} />} label="图片" onClick={onImage} active={imageMenu} />
        <DockButton icon={<BrushIcon size={22} />} label="绘画" onClick={onDraw} />
        <DockButton icon={<ChecklistIcon size={22} />} label="待办" onClick={onTodo} active={panel === 'text'} />
        <DockButton icon={<TextStyleIcon size={22} />} label="文字" onClick={() => onPanel('text')} active={panel === 'text'} />
      </div>
      <div className={`dock-panel${panel === 'text' ? ' active' : ''}`} aria-hidden={panel !== 'text'}>
        <button type="button" className="dock-back" tabIndex={-1} aria-label="收起文字设置"
          onMouseDown={event => event.preventDefault()} onClick={() => onPanel(null)}><ChevronLeftIcon size={18} /></button>
        <div className="dock-panel-body">
          <div className="dock-row">
            <div className="dock-group" role="group" aria-label="文字格式">
              {FORMATS.map(format => <button key={format.kind} type="button" tabIndex={-1} className="dock-format"
                aria-label={format.title} title={format.title} onMouseDown={event => event.preventDefault()}
                onClick={() => onFormat(format.kind)}>{format.sample}</button>)}
            </div>
            <div className="dock-divider" />
            <div className="dock-group" role="group" aria-label="对齐方式">
              {ALIGNS.map(item => <button key={item.value} type="button" tabIndex={-1} className="dock-format"
                aria-label={item.label} title={item.label} onMouseDown={event => event.preventDefault()}
                onClick={() => onAlign(item.value)}><AlignGlyph align={item.value} /></button>)}
            </div>
          </div>
          <div className="dock-row">
            <div className="dock-group" role="group" aria-label="文字颜色">
              <span className="dock-label">文字</span>
              {TEXT_COLORS.map(item => <Swatch key={item.label} color={item.value} label={item.label}
                onPick={() => onColor(item.value)} />)}
            </div>
            <div className="dock-divider" />
            <div className="dock-group" role="group" aria-label="文字底色">
              <span className="dock-label">底色</span>
              {HIGHLIGHTS.map(item => <Swatch key={item.label} color={item.value} label={item.label}
                onPick={() => onHighlight(item.value)} />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
}

const INK = '#1f2937'
const PAPER = '#fffdf8'
const PEN_COLORS = [INK, '#e5484d', '#f76b15', '#2f9e44', '#3578a5', '#7950f2']

/** Full-screen canvas for quick sketches; the result is inserted as a PNG data URL. */
export function DrawingPad({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const history = useRef<string[]>([])
  const [color, setColor] = useState(INK)
  const [width, setWidth] = useState(4)
  const [erasing, setErasing] = useState(false)
  const [dirty, setDirty] = useState(false)

  const paintBackground = (canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')
    if (!context) return
    context.save()
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.fillStyle = PAPER
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.restore()
  }

  useLayoutEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.max(320, Math.round(rect.width * ratio))
    canvas.height = Math.max(320, Math.round(rect.height * ratio))
    paintBackground(canvas)
    history.current = []
    setDirty(false)
    setErasing(false)
  }, [open])

  if (!open) return null

  function position(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    }
  }

  function begin(event: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget
    canvas.setPointerCapture(event.pointerId)
    drawing.current = true
    const context = canvas.getContext('2d')
    if (!context) return
    const point = position(event)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.strokeStyle = erasing ? PAPER : color
    context.lineWidth = (erasing ? width * 3 : width) * (canvas.width / canvas.getBoundingClientRect().width)
    context.beginPath()
    context.moveTo(point.x, point.y)
    context.lineTo(point.x + 0.01, point.y + 0.01)
    context.stroke()
    setDirty(true)
  }

  function move(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return
    const canvas = event.currentTarget
    const context = canvas.getContext('2d')
    if (!context) return
    const point = position(event)
    context.lineTo(point.x, point.y)
    context.stroke()
  }

  function end(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return
    drawing.current = false
    const canvas = event.currentTarget
    try { canvas.releasePointerCapture(event.pointerId) } catch { /* already released */ }
    history.current.push(canvas.toDataURL('image/png'))
    if (history.current.length > 24) history.current.shift()
  }

  function undo() {
    const canvas = canvasRef.current
    if (!canvas) return
    const previous = history.current.pop()
    if (!previous) { paintBackground(canvas); setDirty(false); return }
    const image = new Image()
    image.onload = () => {
      const context = canvas.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      setDirty(true)
    }
    image.src = previous
  }

  function clear() {
    const canvas = canvasRef.current
    if (!canvas) return
    history.current.push(canvas.toDataURL('image/png'))
    paintBackground(canvas)
    setDirty(true)
  }

  return <section className="drawing-layer" role="dialog" aria-modal="true" aria-label="手绘">
    <header className="drawing-head">
      <button type="button" aria-label="取消绘图" onClick={onClose}><CloseIcon size={22} /></button>
      <span>手绘插图</span>
      <button type="button" className="drawing-done" aria-label="插入绘图" onClick={() => {
        const canvas = canvasRef.current
        if (canvas) onInsert(canvas.toDataURL('image/png'))
      }}><CheckIcon size={22} />插入</button>
    </header>
    <div className="drawing-canvas-wrap">
      <canvas ref={canvasRef} className="drawing-canvas" aria-label="绘图区域（支持触摸手写）"
        onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
    </div>
    <footer className="drawing-tools">
      <div className="drawing-colors">{PEN_COLORS.map(value => <button key={value} type="button"
        className={`drawing-color${!erasing && color === value ? ' active' : ''}`} style={{ background: value }}
        aria-label={`画笔颜色 ${value}`} onClick={() => { setColor(value); setErasing(false) }} />)}</div>
      <label className="drawing-size"><span>粗细</span><input type="range" min={1} max={14} step={1} value={width}
        onChange={event => setWidth(Number(event.currentTarget.value))} /></label>
      <div className="drawing-actions">
        <button type="button" className={erasing ? 'active' : ''} aria-pressed={erasing} aria-label="橡皮擦"
          onClick={() => setErasing(value => !value)}><EraserIcon size={20} /></button>
        <button type="button" aria-label="撤销一笔" disabled={!dirty && history.current.length === 0} onClick={undo}><UndoIcon size={20} /></button>
        <button type="button" aria-label="清空画布" onClick={clear}><TrashIcon size={20} /></button>
      </div>
    </footer>
  </section>
}
