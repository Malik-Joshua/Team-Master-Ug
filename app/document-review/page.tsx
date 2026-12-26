'use client'

import { useCallback, useEffect, useState } from 'react'
import Layout from '@/components/Layout'
import { createClient } from '@/lib/supabase/client'
import { Button, Badge } from '@/components/ui'
import { toast } from '@/lib/toast'
import { FileText, ShieldCheck, Check, X, Download, Clock, AlertTriangle } from 'lucide-react'

const DOC_TYPE_LABELS: Record<string, string> = {
  national_id: 'National ID',
  passport: 'Passport',
  passport_photo: 'Passport photo',
  proof_of_address: 'Proof of address',
}
const typeLabel = (t: string) => DOC_TYPE_LABELS[t] || t.replace(/_/g, ' ')

interface PendingDoc {
  id: string
  player_id: string
  player_name: string
  doc_type: string
  file_name: string
  uploaded_at: string
  download_url: string | null
}

export default function DocumentReviewPage() {
  const [role, setRole] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [docs, setDocs] = useState<PendingDoc[]>([])
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const canView = role === 'data_admin' || role === 'admin'

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/player-documents/pending')
      if (res.status === 403) { setDocs([]); return }
      const data = await res.json()
      if (data.migrationRequired) setMigrationNeeded(true)
      setDocs(data.documents || [])
    } catch {
      setDocs([])
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) { setLoading(false); return }
      const { data: profile } = await supabase
        .from('user_profiles').select('role').eq('user_id', authUser.id).single()
      if (cancelled) return
      const r = profile?.role || null
      setRole(r)
      if (r === 'data_admin' || r === 'admin') await load()
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [load])

  async function review(d: PendingDoc, status: 'verified' | 'rejected', note?: string) {
    setBusyId(d.id)
    try {
      const res = await fetch(`/api/player-documents/${d.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        toast(status === 'verified' ? 'Document verified' : 'Document rejected', 'success')
        setRejectingId(null); setRejectNote('')
        setDocs((prev) => prev.filter((x) => x.id !== d.id))
      } else {
        toast(data.error || 'Could not update', 'error')
      }
    } finally {
      setBusyId(null)
    }
  }

  if (loading) {
    return <Layout pageTitle="Document review"><div className="p-8 text-center text-tm-text-3">Loading…</div></Layout>
  }
  if (!canView) {
    return (
      <Layout pageTitle="Document review">
        <div className="max-w-xl mx-auto mt-10 bg-tm-surface border border-tm-border rounded-card p-6 text-center">
          <ShieldCheck className="w-8 h-8 text-tm-text-3 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-tm-text-1 mb-1">No access</h2>
          <p className="text-sm text-tm-text-3">Document review is available to the data admin and admins.</p>
        </div>
      </Layout>
    )
  }

  return (
    <Layout pageTitle="Document review">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-tm-text-1 flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-tm-secondary" /> Document review
            {docs.length > 0 && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-warning/15 text-warning">{docs.length} pending</span>
            )}
          </h1>
          <p className="text-sm text-tm-text-3 mt-1">Registration documents awaiting your verification. Approve or reject each one — the player is notified of the outcome.</p>
        </div>

        {migrationNeeded && (
          <div className="flex items-start gap-3 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-tm-text-1">
            <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
            <div>Document storage isn&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/072_player_documents.sql</code>, then reload.</div>
          </div>
        )}

        {docs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-tm-text-3">
            <ShieldCheck className="w-10 h-10" />
            <p className="text-sm font-medium text-tm-text-1">All caught up</p>
            <p className="text-sm">No documents are waiting for review.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {docs.map((d) => (
              <div key={d.id} className="rounded-card border border-tm-border bg-tm-surface p-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-tm-surface-hover flex items-center justify-center flex-shrink-0">
                      <FileText className="w-4 h-4 text-tm-text-3" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-tm-text-1 truncate">{d.player_name}</div>
                      <div className="text-xs text-tm-text-3 truncate">
                        {typeLabel(d.doc_type)} · {d.file_name} · {new Date(d.uploaded_at).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge tone="warning"><Clock className="w-3 h-3" /> Pending</Badge>
                    {d.download_url && (
                      <a href={d.download_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-tm-text-3 hover:text-tm-secondary px-2 py-1" title="View / download">
                        <Download className="w-4 h-4" /> View
                      </a>
                    )}
                    <Button variant="secondary" icon={Check} disabled={busyId === d.id} onClick={() => review(d, 'verified')}>Verify</Button>
                    <Button variant="ghost" icon={X} disabled={busyId === d.id} onClick={() => { setRejectingId(d.id); setRejectNote('') }}>Reject</Button>
                  </div>
                </div>

                {rejectingId === d.id && (
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      autoFocus value={rejectNote} onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="Reason for rejection (required)"
                      className="flex-1 rounded-[6px] border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none"
                    />
                    <Button variant="danger" disabled={busyId === d.id} onClick={() => rejectNote.trim() ? review(d, 'rejected', rejectNote.trim()) : toast('A reason is required', 'warning')}>Reject</Button>
                    <Button variant="ghost" onClick={() => { setRejectingId(null); setRejectNote('') }}>Cancel</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Layout>
  )
}
