/// <reference types="vite/client" />
import { useInsertionEffect, type ReactNode } from 'react'
import { SIDEBAR_BOTTOM, Slot } from '@leaf-agent/core'
import stylesheet from './style.css?inline'

export function DefaultBase({ children }: { children: ReactNode }) {
  useInsertionEffect(() => {
    const style = document.createElement('style')
    style.dataset.baseUi = 'default'
    style.textContent = stylesheet
    document.head.append(style)
    return () => style.remove()
  }, [])

  return <main className="notebook">
    {children}
    <Slot name={SIDEBAR_BOTTOM} />
  </main>
}
