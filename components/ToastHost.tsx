'use client'

import { useEffect, useState } from 'react'
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react'
import { subscribeToasts, dismissToast, type ToastItem, type ToastType } from '@/lib/toast'

// Per-type accent + icon. Colours come from club-theme CSS vars where it makes
// sense (info uses the club's secondary), so toasts re-theme automatically when
// the club changes its colours.
const TONE: Record<ToastType, { accent: string; icon: typeof Info }> = {
  success: { accent: '#3BA776', icon: CheckCircle2 },
  error: { accent: '#E05757', icon: AlertCircle },
  warning: { accent: '#E0A23B', icon: AlertTriangle },
  info: { accent: 'var(--tm-secondary, #5BA3D9)', icon: Info },
}

function Toast({ item }: { item: ToastItem }) {
  const [leaving, setLeaving] = useState(false)
  const tone = TONE[item.type]
  const Icon = tone.icon
  const close = () => { setLeaving(true); setTimeout(() => dismissToast(item.id), 180) }
  return (
    <div
      role="status"
      className={`pointer-events-auto flex items-start gap-3 w-[min(92vw,380px)] rounded-[12px] border px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.35)] transition-all duration-200 ${leaving ? 'opacity-0 translate-x-3' : 'opacity-100 translate-x-0'}`}
      style={{
        background: 'var(--tm-surface, #15202e)',
        borderColor: 'var(--tm-border, rgba(255,255,255,0.08))',
        borderLeft: `3px solid ${tone.accent}`,
      }}
    >
      <span className="mt-0.5 flex-shrink-0" style={{ color: tone.accent }}>
        <Icon className="h-5 w-5" />
      </span>
      <p className="flex-1 text-sm leading-snug" style={{ color: 'var(--tm-text-1, #EDF2F8)' }}>{item.message}</p>
      <button
        onClick={close}
        aria-label="Dismiss"
        className="flex-shrink-0 rounded-md p-0.5 transition-colors"
        style={{ color: 'var(--tm-text-3, #6b7a8d)' }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

export default function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([])
  useEffect(() => subscribeToasts(setItems), [])
  if (items.length === 0) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[9999] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-4 sm:items-end">
      {items.map((item) => (
        <Toast key={item.id} item={item} />
      ))}
    </div>
  )
}
