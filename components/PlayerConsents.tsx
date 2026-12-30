'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, X, AlertTriangle, ShieldCheck, Clock, FileSignature, Download, Paperclip, FileCheck2 } from 'lucide-react'
import { Button, Badge } from '@/components/ui'
import { toast } from '@/lib/toast'

const CONSENT_LABELS: Record<string, string> = {
  medical_treatment: 'Medical treatment consent',
  code_of_conduct: 'Code of conduct',
  photography: 'Photography / media consent',
  data_protection: 'Data protection & privacy',
  travel: 'Club travel & transport',
}
const CONSENT_DESCRIPTIONS: Record<string, string> = {
  medical_treatment: 'Consent to emergency medical treatment if needed during club activities.',
  code_of_conduct: 'Agreement to abide by the club code of conduct.',
  photography: 'Consent to use photos and video for club communications and media.',
  data_protection: 'Consent to the club storing and processing personal data to run the team.',
  travel: 'Consent to travel with the club to matches, tournaments and training.',
}

interface Consent {
  consent_type: string
  status: 'granted' | 'declined' | 'pending'
  accepted_as?: 'self' | 'guardian' | null
  accepted_by_name?: string | null
  accepted_at?: string | null
  document_id?: string | null
}

function StatusBadge({ status }: { status: Consent['status'] }) {
  if (status === 'granted') return <Badge tone="success"><ShieldCheck className="w-3 h-3" /> Granted</Badge>
  if (status === 'declined') return <Badge tone="danger"><X className="w-3 h-3" /> Declined</Badge>
  return <Badge tone="warning"><Clock className="w-3 h-3" /> Pending</Badge>
}

export default function PlayerConsents({ playerId, mode = 'self' }: { playerId: string; mode?: 'self' | 'staff' }) {
  const [consents, setConsents] = useState<Consent[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [isMinor, setIsMinor] = useState(false)
  const [guardianName, setGuardianName] = useState<string | null>(null)
  const [canRecord, setCanRecord] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [uploading, setUploading] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/player-consents?playerId=${encodeURIComponent(playerId)}`)
      const data = await res.json()
      if (data.migrationRequired) setMigrationNeeded(true)
      setConsents(data.consents || [])
      setIsMinor(!!data.isMinor)
      setGuardianName(data.guardianName || null)
      setCanRecord(!!data.canRecord)
    } catch {
      setConsents([])
    } finally {
      setLoading(false)
    }
  }, [playerId])

  useEffect(() => { load() }, [load])

  async function record(type: string, status: 'granted' | 'declined') {
    setBusy(type)
    try {
      const res = await fetch('/api/player-consents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: playerId, consent_type: type, status }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.migrationRequired) setMigrationNeeded(true)
        toast(data.error || 'Could not record', 'error')
      } else {
        toast(status === 'granted' ? 'Consent recorded' : 'Marked as declined', 'success')
        await load()
      }
    } finally {
      setBusy(null)
    }
  }

  // Upload a scanned, signed consent form and link it to the consent (which
  // also records the consent as granted — the signed form IS the agreement).
  async function attachSigned(type: string, file: File) {
    setUploading(type)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('player_id', playerId)
      fd.append('doc_type', 'consent_form')
      const up = await fetch('/api/player-documents', { method: 'POST', body: fd })
      const upData = await up.json()
      if (!up.ok) { toast(upData.error || 'Upload failed', 'error'); return }
      const current = consents.find((c) => c.consent_type === type)
      const res = await fetch('/api/player-consents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: playerId, consent_type: type, status: current?.status === 'declined' ? 'declined' : 'granted', document_id: upData.document?.id }),
      })
      const data = await res.json()
      if (!res.ok) { if (data.migrationRequired) setMigrationNeeded(true); toast(data.error || 'Could not link form', 'error') }
      else { toast('Signed form attached', 'success'); await load() }
    } finally {
      setUploading(null)
    }
  }

  if (loading) return <div className="text-sm text-tm-text-3 py-3">Loading…</div>

  return (
    <div className="space-y-3">
      {migrationNeeded && (
        <div className="flex items-start gap-2 rounded-[8px] border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-tm-text-1">
          <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
          <div>Consents aren&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/074_medical_consent.sql</code>, then reload.</div>
        </div>
      )}

      {!migrationNeeded && (
        <div className="flex justify-end">
          <a
            href={`/api/player-consents/certificate?playerId=${encodeURIComponent(playerId)}`}
            target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-tm-secondary hover:underline"
          >
            <Download className="w-3.5 h-3.5" /> Download consent record (PDF)
          </a>
        </div>
      )}

      {isMinor && (
        <div className="flex items-start gap-2 rounded-[8px] border border-tm-border bg-tm-surface-hover px-3 py-2 text-xs text-tm-text-1">
          <FileSignature className="w-4 h-4 text-tm-secondary flex-shrink-0 mt-0.5" />
          <div>
            This player is under 18 — consent is given by the <strong>guardian</strong>
            {guardianName ? <> ({guardianName})</> : <> (add a guardian on the profile)</>}.
            {mode === 'self' && ' A parent or guardian should complete these.'}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {consents.map((c) => (
          <div key={c.consent_type} className="rounded-[8px] border border-tm-border bg-tm-surface p-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <div className="text-sm font-medium text-tm-text-1">{CONSENT_LABELS[c.consent_type] || c.consent_type}</div>
                <div className="text-[11px] text-tm-text-3">{CONSENT_DESCRIPTIONS[c.consent_type]}</div>
                {c.status !== 'pending' && c.accepted_by_name && (
                  <div className="text-[11px] text-tm-text-3 mt-0.5">
                    {c.status === 'granted' ? 'Granted' : 'Declined'} by {c.accepted_by_name}
                    {c.accepted_as === 'guardian' ? ' (guardian)' : ''}
                    {c.accepted_at ? ` · ${new Date(c.accepted_at).toLocaleDateString()}` : ''}
                  </div>
                )}
                {/* Signed-form status + optional upload */}
                {c.document_id ? (
                  <div className="inline-flex items-center gap-1 text-[11px] text-success mt-1">
                    <FileCheck2 className="w-3 h-3" /> Signed form on file
                  </div>
                ) : canRecord && !migrationNeeded ? (
                  <label className="inline-flex items-center gap-1 text-[11px] text-tm-secondary mt-1 cursor-pointer hover:underline">
                    <Paperclip className="w-3 h-3" />
                    {uploading === c.consent_type ? 'Uploading…' : 'Attach signed form'}
                    <input
                      type="file" accept="image/*,application/pdf" className="hidden"
                      disabled={uploading === c.consent_type}
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) attachSigned(c.consent_type, f); e.currentTarget.value = '' }}
                    />
                  </label>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <StatusBadge status={c.status} />
                {canRecord && c.status !== 'granted' && (
                  <Button variant="secondary" icon={Check} disabled={busy === c.consent_type} onClick={() => record(c.consent_type, 'granted')}>
                    {isMinor ? 'Guardian grants' : 'I agree'}
                  </Button>
                )}
                {canRecord && c.status !== 'declined' && (
                  <button onClick={() => record(c.consent_type, 'declined')} disabled={busy === c.consent_type} className="text-tm-text-3 hover:text-[#E05757] p-1" title="Decline"><X className="w-4 h-4" /></button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
