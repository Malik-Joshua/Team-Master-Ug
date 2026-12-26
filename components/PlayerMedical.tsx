'use client'

import { useCallback, useEffect, useState } from 'react'
import { HeartPulse, Save, AlertTriangle, Pencil, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/lib/toast'

interface Medical {
  player_id?: string
  blood_group?: string | null
  allergies?: string | null
  chronic_conditions?: string | null
  current_medications?: string | null
  dietary_notes?: string | null
  gp_name?: string | null
  gp_phone?: string | null
  medical_aid_provider?: string | null
  medical_aid_number?: string | null
  notes?: string | null
  updated_at?: string | null
}

const FIELDS: { key: keyof Medical; label: string; full?: boolean; wide?: boolean }[] = [
  { key: 'blood_group', label: 'Blood group' },
  { key: 'allergies', label: 'Allergies', wide: true },
  { key: 'chronic_conditions', label: 'Chronic conditions', wide: true },
  { key: 'current_medications', label: 'Current medications', wide: true },
  { key: 'dietary_notes', label: 'Dietary notes', wide: true },
  { key: 'gp_name', label: 'Doctor / GP name' },
  { key: 'gp_phone', label: 'Doctor / GP phone' },
  { key: 'medical_aid_provider', label: 'Medical aid / insurer' },
  { key: 'medical_aid_number', label: 'Medical aid number' },
  { key: 'notes', label: 'Other notes', wide: true },
]

/**
 * A player's medical record. `mode` only affects copy. The server decides what
 * the caller may see/do and returns canEdit / canViewFull / safetyOnly, which
 * drive the UI here.
 */
export default function PlayerMedical({ playerId, mode = 'self' }: { playerId: string; mode?: 'self' | 'staff' }) {
  const [med, setMed] = useState<Medical>({})
  const [form, setForm] = useState<Medical>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [safetyOnly, setSafetyOnly] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/player-medical?playerId=${encodeURIComponent(playerId)}`)
      const data = await res.json()
      if (data.migrationRequired) setMigrationNeeded(true)
      setMed(data.medical || {})
      setForm(data.medical || {})
      setCanEdit(!!data.canEdit)
      setSafetyOnly(!!data.safetyOnly)
    } catch {
      setMed({})
    } finally {
      setLoading(false)
    }
  }, [playerId])

  useEffect(() => { load() }, [load])

  async function save() {
    setSaving(true)
    try {
      const res = await fetch('/api/player-medical', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, player_id: playerId }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.migrationRequired) setMigrationNeeded(true)
        toast(data.error || 'Could not save', 'error')
      } else {
        toast('Medical info saved', 'success')
        setMed(data.medical || {})
        setForm(data.medical || {})
        setEditing(false)
      }
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="text-sm text-tm-text-3 py-3">Loading…</div>

  // Coach safety-flags-only view.
  if (safetyOnly) {
    const hasAny = med.allergies || med.chronic_conditions
    return (
      <div className="rounded-[8px] border border-warning/30 bg-warning/5 p-3">
        <div className="flex items-center gap-2 mb-2">
          <ShieldAlert className="w-4 h-4 text-warning" />
          <span className="text-sm font-semibold text-tm-text-1">Medical safety flags</span>
        </div>
        {hasAny ? (
          <div className="space-y-1.5 text-sm">
            {med.allergies && <div><span className="text-tm-text-3">Allergies:</span> <span className="text-tm-text-1">{med.allergies}</span></div>}
            {med.chronic_conditions && <div><span className="text-tm-text-3">Conditions:</span> <span className="text-tm-text-1">{med.chronic_conditions}</span></div>}
          </div>
        ) : (
          <p className="text-sm text-tm-text-3">No allergies or conditions on file.</p>
        )}
        <p className="mt-2 text-[11px] text-tm-text-3">Full medical details are restricted to the player, physio and admins.</p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {migrationNeeded && (
        <div className="flex items-start gap-2 rounded-[8px] border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-tm-text-1">
          <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
          <div>Medical records aren&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/074_medical_consent.sql</code>, then reload.</div>
        </div>
      )}

      {!editing ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
            {FIELDS.map((f) => (
              <div key={f.key} className={f.wide ? 'sm:col-span-2' : ''}>
                <div className="text-[11px] uppercase tracking-wide text-tm-text-3">{f.label}</div>
                <div className="text-sm text-tm-text-1">{(med[f.key] as string) || <span className="text-tm-text-3">—</span>}</div>
              </div>
            ))}
          </div>
          {canEdit && (
            <Button variant="secondary" icon={Pencil} onClick={() => { setForm(med); setEditing(true) }}>
              {mode === 'self' ? 'Edit medical info' : 'Edit'}
            </Button>
          )}
          {!canEdit && (
            <p className="text-[11px] text-tm-text-3">Read-only. Medical info is edited by the player or the physio.</p>
          )}
        </>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FIELDS.map((f) => (
              <div key={f.key} className={f.wide ? 'sm:col-span-2' : ''}>
                <label className="block text-[11px] uppercase tracking-wide text-tm-text-3 mb-1">{f.label}</label>
                {f.wide ? (
                  <textarea
                    rows={2}
                    value={(form[f.key] as string) || ''}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none"
                  />
                ) : (
                  <input
                    type="text"
                    value={(form[f.key] as string) || ''}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none"
                  />
                )}
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Button icon={Save} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
            <Button variant="ghost" disabled={saving} onClick={() => { setForm(med); setEditing(false) }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}
