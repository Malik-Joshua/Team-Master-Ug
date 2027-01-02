'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { CalendarClock, Plus, X, AlertTriangle, Trash2, ChevronRight, ListChecks, Users, Gavel, CheckSquare, Save } from 'lucide-react'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

interface Meeting {
  id: string; title: string; meeting_type: string; scheduled_at: string | null
  location: string | null; status: string; minutes: string | null; open_actions?: number
}
interface Detail {
  meeting: Meeting
  agenda: { id: string; title: string; notes: string | null; position: number }[]
  attendees: { id: string; name: string; present: boolean }[]
  resolutions: { id: string; title: string; detail: string | null; passed: boolean; decided_at: string | null }[]
  actions: { id: string; description: string; assignee_name: string | null; due_date: string | null; status: string }[]
}

const TYPES = [{ v: 'committee', l: 'Committee' }, { v: 'board', l: 'Board' }, { v: 'agm', l: 'AGM' }, { v: 'general', l: 'General' }, { v: 'other', l: 'Other' }]
const tlabel = (v: string) => TYPES.find((t) => t.v === v)?.l || v

export default function MeetingsPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ title: '', meeting_type: 'committee', scheduled_at: '', location: '' })
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [minutesDraft, setMinutesDraft] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/secretariat/meetings', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      if (data.migrationRequired) { setMigrationNeeded(true); return }
      setMeetings(data.meetings || [])
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const openDetail = async (id: string) => {
    const res = await fetch(`/api/secretariat/meetings/${id}`, { cache: 'no-store' })
    if (!res.ok) { toast('Could not load meeting', 'error'); return }
    const d = await res.json()
    setDetail(d); setMinutesDraft(d.meeting.minutes || '')
  }
  const reloadDetail = () => { if (detail) openDetail(detail.meeting.id) }

  const create = async () => {
    if (!form.title.trim()) { toast('A title is required', 'error'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/secretariat/meetings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const data = await res.json()
      if (!res.ok) { toast(data.error || 'Failed', 'error'); return }
      toast('Meeting scheduled', 'success'); setShowNew(false)
      setForm({ title: '', meeting_type: 'committee', scheduled_at: '', location: '' }); load()
    } finally { setSaving(false) }
  }
  const updateMeeting = async (body: any) => {
    if (!detail) return
    const res = await fetch('/api/secretariat/meetings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: detail.meeting.id, ...body }) })
    if (res.ok) { reloadDetail(); load() } else toast('Update failed', 'error')
  }
  const deleteMeeting = async (id: string) => {
    if (!(await confirmUser('Delete this meeting and its agenda/attendees?'))) return
    const res = await fetch(`/api/secretariat/meetings?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Deleted', 'success'); setDetail(null); load() } else toast('Delete failed', 'error')
  }
  const addItem = async (kind: string, body: any) => {
    if (!detail) return
    const res = await fetch(`/api/secretariat/meetings/${detail.meeting.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, ...body }) })
    if (res.ok) { reloadDetail(); load() } else { const d = await res.json(); toast(d.error || 'Failed', 'error') }
  }
  const patchItem = async (kind: string, itemId: string, body: any) => {
    if (!detail) return
    const res = await fetch(`/api/secretariat/meetings/${detail.meeting.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, itemId, ...body }) })
    if (res.ok) { reloadDetail(); load() } else toast('Update failed', 'error')
  }
  const delItem = async (kind: string, itemId: string) => {
    if (!detail) return
    const res = await fetch(`/api/secretariat/meetings/${detail.meeting.id}?kind=${kind}&itemId=${itemId}`, { method: 'DELETE' })
    if (res.ok) reloadDetail(); else toast('Delete failed', 'error')
  }

  return (
    <Layout pageTitle="Meetings">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-tm-text-1"><CalendarClock className="h-6 w-6 text-tm-secondary" /> Meetings &amp; governance</h1>
            <p className="text-sm text-tm-text-3">Schedule meetings, set agendas, track attendance, record minutes, resolutions and action items.</p>
          </div>
          {!denied && <button onClick={() => setShowNew(true)} className="flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90"><Plus className="h-4 w-4" /> Schedule</button>}
        </div>

        {denied && <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center text-sm text-tm-text-3">This module is for the Secretariat and admins.</div>}
        {migrationNeeded && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" /><span>Run migration <code>082_secretariat.sql</code> to enable meetings.</span>
          </div>
        )}

        {!denied && !migrationNeeded && (loading ? <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
          : meetings.length === 0 ? <p className="py-8 text-center text-sm text-tm-text-3">No meetings yet.</p>
          : (
            <div className="space-y-2">
              {meetings.map((m) => (
                <button key={m.id} onClick={() => openDetail(m.id)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-tm-border bg-tm-surface p-4 text-left hover:bg-tm-surface-hover">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-tm-text-1">{m.title}</h3>
                      <span className="rounded-full bg-tm-bg px-2 py-0.5 text-xs font-medium text-tm-text-3">{tlabel(m.meeting_type)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${m.status === 'held' ? 'bg-success/15 text-success' : m.status === 'cancelled' ? 'bg-tm-bg text-tm-text-3' : 'bg-tm-secondary/15 text-tm-secondary'}`}>{m.status}</span>
                      {!!m.open_actions && <span className="rounded-full bg-warning/15 px-2 py-0.5 text-xs font-semibold text-warning">{m.open_actions} open action{m.open_actions > 1 ? 's' : ''}</span>}
                    </div>
                    <p className="mt-1 text-xs text-tm-text-3">{m.scheduled_at ? new Date(m.scheduled_at).toLocaleString() : 'Unscheduled'}{m.location ? ` · ${m.location}` : ''}</p>
                  </div>
                  <ChevronRight className="h-5 w-5 flex-shrink-0 text-tm-text-3" />
                </button>
              ))}
            </div>
          ))}
      </div>

      {/* New meeting modal */}
      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShowNew(false)}>
          <div className="w-full max-w-lg rounded-xl border border-tm-border bg-tm-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between"><h3 className="text-lg font-bold text-tm-text-1">Schedule meeting</h3><button onClick={() => setShowNew(false)} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover"><X className="h-5 w-5" /></button></div>
            <div className="space-y-3">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Monthly committee meeting" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <div className="grid grid-cols-2 gap-3">
                <div><label className="mb-1 block text-xs text-tm-text-3">Type</label>
                  <select value={form.meeting_type} onChange={(e) => setForm({ ...form, meeting_type: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1">{TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
                </div>
                <div><label className="mb-1 block text-xs text-tm-text-3">Date &amp; time</label>
                  <input type="datetime-local" value={form.scheduled_at} onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
                </div>
              </div>
              <input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Location (optional)" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <button onClick={create} disabled={saving} className="w-full rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90 disabled:opacity-60">{saving ? 'Scheduling…' : 'Schedule meeting'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Meeting detail */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4" onClick={() => setDetail(null)}>
          <div className="my-4 w-full max-w-2xl rounded-xl border border-tm-border bg-tm-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-tm-text-1">{detail.meeting.title}</h3>
                <p className="text-xs text-tm-text-3">{detail.meeting.scheduled_at ? new Date(detail.meeting.scheduled_at).toLocaleString() : 'Unscheduled'}{detail.meeting.location ? ` · ${detail.meeting.location}` : ''}</p>
              </div>
              <div className="flex items-center gap-1">
                <select value={detail.meeting.status} onChange={(e) => updateMeeting({ status: e.target.value })} className="rounded-md border border-tm-border bg-tm-bg px-2 py-1 text-xs text-tm-text-1">
                  <option value="scheduled">Scheduled</option><option value="held">Held</option><option value="cancelled">Cancelled</option>
                </select>
                <button onClick={() => deleteMeeting(detail.meeting.id)} title="Delete meeting" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-[#E05757]"><Trash2 className="h-4 w-4" /></button>
                <button onClick={() => setDetail(null)} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover"><X className="h-5 w-5" /></button>
              </div>
            </div>

            <div className="space-y-4">
              <Section icon={ListChecks} title="Agenda">
                <AddRow placeholder="Agenda item…" onAdd={(v) => addItem('agenda', { title: v })} />
                {detail.agenda.map((a) => (
                  <Row key={a.id} onDelete={() => delItem('agenda', a.id)}><span className="text-tm-text-1">{a.position}. {a.title}</span></Row>
                ))}
              </Section>

              <Section icon={Users} title="Attendance">
                <AddRow placeholder="Attendee name…" onAdd={(v) => addItem('attendee', { name: v, present: true })} />
                {detail.attendees.map((a) => (
                  <Row key={a.id} onDelete={() => delItem('attendee', a.id)}>
                    <label className="flex items-center gap-2 text-tm-text-1">
                      <input type="checkbox" checked={a.present} onChange={(e) => patchItem('attendee', a.id, { present: e.target.checked })} />
                      {a.name} {a.present ? <span className="text-xs text-success">present</span> : <span className="text-xs text-tm-text-3">absent</span>}
                    </label>
                  </Row>
                ))}
              </Section>

              <Section icon={Gavel} title="Resolutions">
                <AddRow placeholder="Resolution…" onAdd={(v) => addItem('resolution', { title: v, passed: true })} />
                {detail.resolutions.map((r) => (
                  <Row key={r.id} onDelete={() => delItem('resolution', r.id)}>
                    <span className="text-tm-text-1">{r.title}</span> {r.passed ? <span className="text-xs text-success">passed</span> : <span className="text-xs text-[#E05757]">not passed</span>}
                  </Row>
                ))}
              </Section>

              <Section icon={CheckSquare} title="Action items">
                <AddRow placeholder="Action item…" onAdd={(v) => addItem('action', { description: v })} />
                {detail.actions.map((a) => (
                  <Row key={a.id} onDelete={() => delItem('action', a.id)}>
                    <div className="flex flex-1 items-center justify-between gap-2">
                      <span className="text-tm-text-1">{a.description}{a.assignee_name ? <span className="text-tm-text-3"> · {a.assignee_name}</span> : ''}</span>
                      <select value={a.status} onChange={(e) => patchItem('action', a.id, { status: e.target.value })} className="rounded-md border border-tm-border bg-tm-bg px-2 py-0.5 text-xs text-tm-text-1">
                        <option value="open">Open</option><option value="in_progress">In progress</option><option value="done">Done</option><option value="cancelled">Cancelled</option>
                      </select>
                    </div>
                  </Row>
                ))}
              </Section>

              <div>
                <label className="mb-1 flex items-center gap-2 text-sm font-semibold text-tm-text-1"><Save className="h-4 w-4 text-tm-secondary" /> Minutes</label>
                <textarea value={minutesDraft} onChange={(e) => setMinutesDraft(e.target.value)} rows={4} placeholder="Record the meeting minutes…" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
                <button onClick={() => updateMeeting({ minutes: minutesDraft })} className="mt-2 rounded-lg bg-tm-primary px-3 py-1.5 text-sm font-semibold text-tm-on-primary hover:opacity-90">Save minutes</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}

function Section({ icon: Icon, title, children }: { icon: any; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-tm-border bg-tm-bg p-3">
      <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-tm-text-1"><Icon className="h-4 w-4 text-tm-secondary" /> {title}</h4>
      <div className="space-y-1.5">{children}</div>
    </div>
  )
}
function Row({ children, onDelete }: { children: React.ReactNode; onDelete: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-tm-surface px-2.5 py-1.5 text-sm">
      <div className="min-w-0 flex-1">{children}</div>
      <button onClick={onDelete} className="flex-shrink-0 rounded p-1 text-tm-text-3 hover:text-[#E05757]"><Trash2 className="h-3.5 w-3.5" /></button>
    </div>
  )
}
function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('')
  const submit = () => { if (v.trim()) { onAdd(v.trim()); setV('') } }
  return (
    <div className="flex items-center gap-2">
      <input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit() }} placeholder={placeholder} className="flex-1 rounded-md border border-tm-border bg-tm-surface px-2.5 py-1.5 text-sm text-tm-text-1" />
      <button onClick={submit} className="rounded-md bg-tm-secondary/20 px-2.5 py-1.5 text-sm font-semibold text-tm-secondary hover:bg-tm-secondary/30"><Plus className="h-4 w-4" /></button>
    </div>
  )
}
