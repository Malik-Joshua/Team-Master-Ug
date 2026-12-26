'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText, Upload, Trash2, Check, X, Download, ShieldCheck, Clock, AlertTriangle } from 'lucide-react'
import { Button, Badge } from '@/components/ui'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

const DOC_TYPES = [
  { value: 'national_id', label: 'National ID' },
  { value: 'passport', label: 'Passport' },
  { value: 'passport_photo', label: 'Passport photo' },
  { value: 'proof_of_address', label: 'Proof of address' },
] as const

interface DocRow {
  id: string
  player_id: string
  doc_type: string
  file_name: string
  status: 'pending' | 'verified' | 'rejected'
  review_note: string | null
  uploaded_at: string
  download_url: string | null
}

const typeLabel = (t: string) => DOC_TYPES.find((d) => d.value === t)?.label || t.replace(/_/g, ' ')

function StatusBadge({ status }: { status: DocRow['status'] }) {
  if (status === 'verified') return <Badge tone="success"><ShieldCheck className="w-3 h-3" /> Verified</Badge>
  if (status === 'rejected') return <Badge tone="danger"><X className="w-3 h-3" /> Rejected</Badge>
  return <Badge tone="warning"><Clock className="w-3 h-3" /> Pending</Badge>
}

/**
 * Registration documents for one player. `mode` only affects copy:
 *   - 'self'  : the player managing their own documents
 *   - 'staff' : data_admin / admin managing a player's documents
 * The server enforces the real access + verify permissions; `canVerify`
 * (returned by the API) decides whether the verify/reject controls show.
 */
export default function PlayerDocuments({ playerId, mode = 'self' }: { playerId: string; mode?: 'self' | 'staff' }) {
  const [docs, setDocs] = useState<DocRow[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [canVerify, setCanVerify] = useState(false)
  const [docType, setDocType] = useState<string>('national_id')
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/player-documents?playerId=${encodeURIComponent(playerId)}`)
      const data = await res.json()
      if (data.migrationRequired) setMigrationNeeded(true)
      setDocs(data.documents || [])
      setCanVerify(!!data.canVerify)
    } catch {
      setDocs([])
    } finally {
      setLoading(false)
    }
  }, [playerId])

  useEffect(() => { load() }, [load])

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) e.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('player_id', playerId)
      fd.append('doc_type', docType)
      const res = await fetch('/api/player-documents', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) {
        if (data.migrationRequired) setMigrationNeeded(true)
        toast(data.error || 'Upload failed', 'error')
      } else {
        toast(`${typeLabel(docType)} uploaded — pending review`, 'success')
        await load()
      }
    } catch {
      toast('Upload failed', 'error')
    } finally {
      setUploading(false)
    }
  }

  async function remove(d: DocRow) {
    const ok = await confirmUser(`Delete this ${typeLabel(d.doc_type)}? This can't be undone.`, { confirmText: 'Delete', tone: 'danger' })
    if (!ok) return
    const res = await fetch(`/api/player-documents?id=${d.id}`, { method: 'DELETE' })
    if (res.ok) { toast('Document deleted', 'success'); await load() }
    else { const e = await res.json().catch(() => ({})); toast(e.error || 'Delete failed', 'error') }
  }

  async function review(d: DocRow, status: 'verified' | 'rejected', note?: string) {
    const res = await fetch(`/api/player-documents/${d.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, note }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      toast(status === 'verified' ? 'Document verified' : 'Document rejected', 'success')
      setRejectingId(null); setRejectNote('')
      await load()
    } else {
      toast(data.error || 'Could not update', 'error')
    }
  }

  return (
    <div className="space-y-3">
      {migrationNeeded && (
        <div className="flex items-start gap-2 rounded-[8px] border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-tm-text-1">
          <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
          <div>Document storage isn&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/072_player_documents.sql</code>, then reload.</div>
        </div>
      )}

      {/* Upload row */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={docType}
          onChange={(e) => setDocType(e.target.value)}
          className="rounded-[6px] border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none"
        >
          {DOC_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" onChange={onFile} className="hidden" />
        <Button variant="secondary" icon={Upload} disabled={uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? 'Uploading…' : 'Upload document'}
        </Button>
        <span className="text-[11px] text-tm-text-3">PDF or image, up to 10MB · private</span>
      </div>

      {/* List */}
      {loading ? (
        <div className="text-sm text-tm-text-3 py-3">Loading…</div>
      ) : docs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-tm-text-3">
          <FileText className="w-6 h-6" />
          {mode === 'self' ? 'No documents uploaded yet.' : 'This player has no documents yet.'}
        </div>
      ) : (
        <div className="space-y-2">
          {docs.map((d) => (
            <div key={d.id} className="rounded-[8px] border border-tm-border bg-tm-surface p-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-tm-text-3 flex-shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-tm-text-1 truncate">{typeLabel(d.doc_type)}</div>
                    <div className="text-[11px] text-tm-text-3 truncate">{d.file_name} · {new Date(d.uploaded_at).toLocaleDateString()}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <StatusBadge status={d.status} />
                  {d.download_url && (
                    <a href={d.download_url} target="_blank" rel="noopener noreferrer" className="text-tm-text-3 hover:text-tm-secondary p-1" title="Download"><Download className="w-4 h-4" /></a>
                  )}
                  {canVerify && d.status !== 'verified' && (
                    <button onClick={() => review(d, 'verified')} className="text-tm-text-3 hover:text-success p-1" title="Verify"><Check className="w-4 h-4" /></button>
                  )}
                  {canVerify && d.status !== 'rejected' && (
                    <button onClick={() => { setRejectingId(d.id); setRejectNote('') }} className="text-tm-text-3 hover:text-[#E05757] p-1" title="Reject"><X className="w-4 h-4" /></button>
                  )}
                  <button onClick={() => remove(d)} className="text-tm-text-3 hover:text-[#E05757] p-1" title="Delete"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>

              {d.status === 'rejected' && d.review_note && (
                <div className="mt-2 text-xs text-[#E05757] bg-[#E05757]/5 rounded-[6px] px-2 py-1.5">Rejected: {d.review_note}</div>
              )}

              {rejectingId === d.id && (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    autoFocus value={rejectNote} onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Reason for rejection (required)"
                    className="flex-1 rounded-[6px] border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none"
                  />
                  <Button variant="danger" onClick={() => rejectNote.trim() ? review(d, 'rejected', rejectNote.trim()) : toast('A reason is required', 'warning')}>Reject</Button>
                  <Button variant="ghost" onClick={() => { setRejectingId(null); setRejectNote('') }}>Cancel</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
