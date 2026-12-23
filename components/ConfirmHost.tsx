'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, HelpCircle } from 'lucide-react'
import { subscribeConfirm, resolveConfirm } from '@/lib/confirm'

interface State {
  id: number
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  tone?: 'default' | 'danger'
}

export default function ConfirmHost() {
  const [state, setState] = useState<State | null>(null)

  useEffect(() => subscribeConfirm(setState), [])

  // Keyboard: Esc cancels, Enter confirms.
  useEffect(() => {
    if (!state) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') resolveConfirm(state.id, false)
      if (e.key === 'Enter') resolveConfirm(state.id, true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state])

  if (!state) return null
  const danger = state.tone === 'danger'
  const Icon = danger ? AlertTriangle : HelpCircle
  const accent = danger ? '#E05757' : 'var(--tm-secondary, #5BA3D9)'

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4"
      onClick={() => resolveConfirm(state.id, false)}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="w-[min(92vw,420px)] rounded-[14px] border p-5 shadow-[0_20px_60px_rgba(0,0,0,0.45)]"
        style={{ background: 'var(--tm-surface, #15202e)', borderColor: 'var(--tm-border, rgba(255,255,255,0.08))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full" style={{ background: `${danger ? 'rgba(224,87,87,0.12)' : 'var(--tm-secondary-subtle, rgba(91,163,217,0.12))'}`, color: accent }}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            {state.title && <h3 className="text-base font-semibold mb-1" style={{ color: 'var(--tm-text-1, #EDF2F8)' }}>{state.title}</h3>}
            <p className="text-sm leading-snug" style={{ color: state.title ? 'var(--tm-text-2, #AEB9C6)' : 'var(--tm-text-1, #EDF2F8)' }}>{state.message}</p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            onClick={() => resolveConfirm(state.id, false)}
            className="rounded-[7px] px-4 py-2 text-sm font-medium border transition-colors"
            style={{ color: 'var(--tm-text-2, #AEB9C6)', borderColor: 'var(--tm-border, rgba(255,255,255,0.08))', background: 'transparent' }}
          >
            {state.cancelText || 'Cancel'}
          </button>
          <button
            autoFocus
            onClick={() => resolveConfirm(state.id, true)}
            className="rounded-[7px] px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ background: accent, color: danger ? '#fff' : 'var(--tm-on-secondary, #0B1118)' }}
          >
            {state.confirmText || 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  )
}
