// Lightweight, theme-aware toast system. A module-level store so any file can
// call `toast(message)` as a drop-in for `alert(message)` without wiring a
// context provider through every component. <ToastHost /> (mounted once in the
// root layout) subscribes and renders them in the club's current theme.

export type ToastType = 'success' | 'error' | 'info' | 'warning'
export interface ToastItem { id: number; message: string; type: ToastType }

type Listener = (items: ToastItem[]) => void

let items: ToastItem[] = []
const listeners = new Set<Listener>()
let seq = 0

function emit() { listeners.forEach((l) => l(items)) }

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  listener(items)
  return () => { listeners.delete(listener) }
}

export function dismissToast(id: number) {
  items = items.filter((i) => i.id !== id)
  emit()
}

// Guess a tone from the wording so a plain `toast('…')` (replacing `alert`)
// still colours success vs. error correctly without every call site changing.
function inferType(message: string): ToastType {
  const m = (message || '').toLowerCase()
  if (/(error|failed|could not|couldn't|cannot|can't|invalid|unable|not allowed|must |required|try again|went wrong|denied|no )/.test(m)) return 'error'
  if (/(success|created|saved|updated|deleted|removed|sent|added|recorded|scheduled|completed|done|notified|imported|uploaded)/.test(m)) return 'success'
  return 'info'
}

export function toast(message: string, type?: ToastType): number {
  const resolved = type || inferType(message)
  const id = ++seq
  items = [...items, { id, message, type: resolved }]
  emit()
  const ttl = resolved === 'error' ? 6500 : 4000
  if (typeof window !== 'undefined') window.setTimeout(() => dismissToast(id), ttl)
  return id
}
