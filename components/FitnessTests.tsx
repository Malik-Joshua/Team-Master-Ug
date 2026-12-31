'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, Save, AlertTriangle, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

interface FitnessTest {
  id: string
  test_date: string
  score: number
  test_type?: string | null
  raw_value?: number | null
  raw_unit?: string | null
  notes?: string | null
}

const TEST_TYPES = [
  { value: '', label: '— (unspecified)' },
  { value: 'beep', label: 'Beep / bleep test' },
  { value: 'yoyo', label: 'Yo-yo intermittent' },
  { value: 'bronco', label: 'Bronco' },
  { value: 'sprint', label: 'Sprint time' },
  { value: 'other', label: 'Other' },
]

/**
 * A player's fitness-test history + a record form. The server gates who may
 * edit; `canEdit` from the GET drives whether the form shows. Used by the
 * physio dashboard (staff) and read-only on the player's own profile.
 */
export default function FitnessTests({ playerId }: { playerId: string }) {
  const [tests, setTests] = useState<FitnessTest[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)

  const [score, setScore] = useState('')
  const [testDate, setTestDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [testType, setTestType] = useState('')
  const [rawValue, setRawValue] = useState('')
  const [rawUnit, setRawUnit] = useState('')
  const [notes, setNotes] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/fitness-tests?playerId=${encodeURIComponent(playerId)}`, { cache: 'no-store' })
      const data = await res.json()
      if (data.migrationRequired) setMigrationNeeded(true)
      setTests(data.tests || [])
      setCanEdit(!!data.canEdit)
    } catch {
      setTests([])
    } finally {
      setLoading(false)
    }
  }, [playerId])

  useEffect(() => { load() }, [load])

  async function save() {
    const n = Number(score)
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      toast('Enter a fitness score between 0 and 100', 'error'); return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/fitness-tests', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          player_id: playerId, score: n, test_date: testDate,
          test_type: testType || null, raw_value: rawValue || null,
          raw_unit: rawUnit || null, notes: notes || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.migrationRequired) setMigrationNeeded(true)
        toast(data.error || 'Could not save', 'error')
      } else {
        toast('Fitness test recorded', 'success')
        setScore(''); setRawValue(''); setRawUnit(''); setNotes('')
        load()
      }
    } finally {
      setSaving(false)
    }
  }

  async function remove(id: string) {
    const ok = await confirmUser('This removes the recorded score.', { title: 'Delete fitness test?', confirmText: 'Delete', tone: 'danger' })
    if (!ok) return
    const res = await fetch(`/api/fitness-tests?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (res.ok) { toast('Deleted', 'success'); load() } else { toast('Could not delete', 'error') }
  }

  if (loading) return <div className="text-sm text-tm-text-3 py-3">Loading…</div>

  return (
    <div className="space-y-4">
      {migrationNeeded && (
        <div className="flex items-start gap-2 rounded-[8px] border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-tm-text-1">
          <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
          <div>Fitness tests aren&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/080_fitness_tests.sql</code>, then reload.</div>
        </div>
      )}

      {canEdit && (
        <div className="rounded-[8px] border border-tm-border bg-tm-surface-hover/40 p-3 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-tm-text-1">
            <Activity className="w-4 h-4 text-tm-secondary" /> Record a fitness test
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="col-span-1">
              <span className="block text-[11px] text-tm-text-3 mb-1">Fitness score (0–100) *</span>
              <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)}
                className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none" placeholder="e.g. 78" />
            </label>
            <label className="col-span-1">
              <span className="block text-[11px] text-tm-text-3 mb-1">Test date</span>
              <input type="date" value={testDate} onChange={(e) => setTestDate(e.target.value)}
                className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none" />
            </label>
            <label className="col-span-1">
              <span className="block text-[11px] text-tm-text-3 mb-1">Test type</span>
              <select value={testType} onChange={(e) => setTestType(e.target.value)}
                className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none">
                {TEST_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            <label className="col-span-1">
              <span className="block text-[11px] text-tm-text-3 mb-1">Raw result (optional)</span>
              <div className="flex gap-1">
                <input value={rawValue} onChange={(e) => setRawValue(e.target.value)}
                  className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none" placeholder="11.5" />
                <input value={rawUnit} onChange={(e) => setRawUnit(e.target.value)}
                  className="w-16 rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none" placeholder="unit" />
              </div>
            </label>
          </div>
          <label className="block">
            <span className="block text-[11px] text-tm-text-3 mb-1">Notes (optional)</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-[6px] border border-tm-border bg-tm-surface px-2 py-1.5 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none" placeholder="Context for this test…" />
          </label>
          <div className="flex justify-end">
            <Button onClick={save} disabled={saving} className="gap-1.5">
              <Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Record test'}
            </Button>
          </div>
          <p className="text-[11px] text-tm-text-3">
            The score (0–100) is what the player&apos;s overall rating uses for fitness. A newer test counts more;
            an old one decays toward neutral until a fresh test replaces it. If no test is on record, the rating
            falls back to recent training attendance and is flagged low-confidence.
          </p>
        </div>
      )}

      <div>
        <div className="text-sm font-semibold text-tm-text-1 mb-2">Fitness history</div>
        {tests.length === 0 ? (
          <p className="text-sm text-tm-text-3">No fitness tests recorded yet.</p>
        ) : (
          <div className="space-y-1.5">
            {tests.map((t) => (
              <div key={t.id} className="flex items-center justify-between rounded-[6px] border border-tm-border bg-tm-surface px-3 py-2">
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-tm-secondary/15 text-sm font-black text-tm-secondary">{Math.round(t.score)}</span>
                  <div className="text-sm">
                    <div className="text-tm-text-1">{t.test_date}{t.test_type ? ` · ${t.test_type}` : ''}</div>
                    <div className="text-[11px] text-tm-text-3">
                      {t.raw_value != null ? `${t.raw_value}${t.raw_unit ? ' ' + t.raw_unit : ''}` : ''}{t.notes ? ` — ${t.notes}` : ''}
                    </div>
                  </div>
                </div>
                {canEdit && (
                  <button onClick={() => remove(t.id)} className="text-tm-text-3 hover:text-danger" title="Delete"><Trash2 className="w-4 h-4" /></button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
