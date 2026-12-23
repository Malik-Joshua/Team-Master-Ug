// Themed, promise-based confirm dialog — a drop-in for the native window.confirm
// so every "are you sure?" popup matches the club theme instead of the browser's
// grey OS dialog. Same module-store pattern as lib/toast: <ConfirmHost/> (mounted
// once in the root layout) renders the current request.

export interface ConfirmOptions {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  tone?: 'default' | 'danger'
}

interface ConfirmRequest extends ConfirmOptions {
  id: number
  resolve: (value: boolean) => void
}

let current: ConfirmRequest | null = null
const listeners = new Set<(c: ConfirmRequest | null) => void>()
let seq = 0

function emit() { listeners.forEach((l) => l(current)) }

export function subscribeConfirm(listener: (c: ConfirmRequest | null) => void): () => void {
  listeners.add(listener)
  listener(current)
  return () => { listeners.delete(listener) }
}

// Resolve the active request (OK = true, Cancel = false).
export function resolveConfirm(id: number, value: boolean) {
  if (current && current.id === id) {
    const r = current
    current = null
    emit()
    r.resolve(value)
  }
}

// Infer a destructive tone/label so replaced window.confirm() calls get a red
// button automatically without every call site passing options.
function inferTone(message: string): 'default' | 'danger' {
  return /\b(delete|remove|clear|discard|permanently|cannot be undone|wipe)\b/i.test(message || '') ? 'danger' : 'default'
}

/**
 * Drop-in replacement for window.confirm(): `if (!(await confirmUser(msg)))`.
 * Returns a Promise<boolean>. Options are optional; tone/label are inferred
 * from the message when not given.
 */
export function confirmUser(message: string, opts: Partial<ConfirmOptions> = {}): Promise<boolean> {
  return new Promise((resolve) => {
    current = {
      id: ++seq,
      message,
      title: opts.title,
      confirmText: opts.confirmText,
      cancelText: opts.cancelText,
      tone: opts.tone || inferTone(message),
      resolve,
    }
    emit()
  })
}
