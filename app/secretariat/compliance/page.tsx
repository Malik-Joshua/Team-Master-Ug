'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { ShieldAlert, Plus, X, AlertTriangle, CheckCircle2, Trash2, Clock } from 'lucide-react'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

interface Item {
  id: string; title: string; category: string; due_date: string | null
  status: string; responsible: string | null; notes: string | null; overdue: boolean
}

const CATEGORIES = [
  { v: 'registration', l: 'Registration' }, { v: 'insurance', l: 'Insurance' }, { v: 'safeguarding', l: 'Safeguarding' },
  { v: 'federation', l: 'Federation' }, { v: 'license', l: 'License' }, { v: 'tax', l: 'Tax' }, { v: 'other', l: 'Other' },
]
const label = (v: string) => CATEGORIES.find((c) => c.v === v)?.l || v

function StatusPill({ item }: { item: Item }) {
  if (item.overdue) return <span className="rounded-full bg-[#E05757]/15 px-2 py-0.5 text-xs font-semibold text-[#E05757]">Overdue</span>
  const map: Record<string, string> = {
    pending: 'bg-warning/15 text-warning', submitted: 'bg-tm-secondary/15 text-tm-secondary',
    approved: 'bg-success/15 text-success', waived: 'bg-tm-bg text-tm-text-3',
  }
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${map[item.status] || 'bg-tm-bg text-tm-text-3'}`}>{item.status[0].toUpperCase() + item.status.slice(1)}</span>
}

export default function CompliancePage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ title: '', category: 'registration', due_date: '', responsible: '', notes: '' })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/secretariat/compliance', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      if (data.migrationRequired) { setMigrationNeeded(true); return }
      setItems(data.items || [])
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    if (!form.title.trim()) { toast('A title is required', 'error'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/secretariat/compliance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const data = await res.json()
      if (!res.ok) { toast(data.error || 'Failed', 'error'); return }
      toast('Requirement added', 'success'); setShowNew(false)
      setForm({ title: '', category: 'registration', due_date: '', responsible: '', notes: '' }); load()
    } finally { setSaving(false) }
  }
  const setStatus = async (id: string, status: string) => {
    const res = await fetch('/api/secretariat/compliance', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }) })
    if (res.ok) load(); else toast('Update failed', 'error')
  }
  const remove = async (id: string) => {
    if (!(await confirmUser('Delete this compliance item?'))) return
    const res = await fetch(`/api/secretariat/compliance?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Deleted', 'success'); load() } else toast('Delete failed', 'error')
  }

  const overdue = items.filter((i) => i.overdue).length
  const pending = items.filter((i) => i.status === 'pending' && !i.overdue).length
  const done = items.filter((i) => i.status === 'approved' || i.status === 'waived').length

  return (
    <Layout pageTitle="Compliance">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-tm-text-1"><ShieldAlert className="h-6 w-6 text-tm-secondary" /> Compliance</h1>
            <p className="text-sm text-tm-text-3">Track registration, insurance, safeguarding and federation requirements, with deadlines and statuses.</p>
          </div>
          {!denied && <button onClick={() => setShowNew(true)} className="flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90"><Plus className="h-4 w-4" /> New</button>}
        </div>

        {denied && <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center text-sm text-tm-text-3">This module is for the Secretariat and admins.</div>}
        {migrationNeeded && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" /><span>Run migration <code>082_secretariat.sql</code> to enable the compliance tracker.</span>
          </div>
        )}

        {!denied && !migrationNeeded && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Overdue</p><p className="text-xl font-bold text-[#E05757]">{overdue}</p></div>
              <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Pending</p><p className="text-xl font-bold text-warning">{pending}</p></div>
              <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Cleared</p><p className="text-xl font-bold text-success">{done}</p></div>
            </div>

            {loading ? <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
              : items.length === 0 ? <p className="py-8 text-center text-sm text-tm-text-3">No compliance items yet.</p>
              : (
                <div className="space-y-2">
                  {items.map((i) => (
                    <div key={i.id} className="rounded-xl border border-tm-border bg-tm-surface p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-tm-text-1">{i.title}</h3>
                            <span className="rounded-full bg-tm-bg px-2 py-0.5 text-xs font-medium text-tm-text-3">{label(i.category)}</span>
                            <StatusPill item={i} />
                          </div>
                          <p className="mt-1 flex items-center gap-3 text-xs text-tm-text-3">
                            {i.due_date && <span className="flex items-center gap-1"><Clock className="h-3 w-3" /> Due {new Date(i.due_date).toLocaleDateString()}</span>}
                            {i.responsible && <span>Owner: {i.responsible}</span>}
                          </p>
                          {i.notes && <p className="mt-1 text-sm text-tm-text-2">{i.notes}</p>}
                        </div>
                        <div className="flex flex-shrink-0 items-center gap-1">
                          {i.status !== 'approved' && <button onClick={() => setStatus(i.id, 'approved')} title="Mark approved" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-success"><CheckCircle2 className="h-4 w-4" /></button>}
                          <select value={i.status} onChange={(e) => setStatus(i.id, e.target.value)} className="rounded-md border border-tm-border bg-tm-bg px-2 py-1 text-xs text-tm-text-1">
                            <option value="pending">Pending</option><option value="submitted">Submitted</option><option value="approved">Approved</option><option value="waived">Waived</option>
                          </select>
                          <button onClick={() => remove(i.id)} title="Delete" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-[#E05757]"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
          </>
        )}
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShowNew(false)}>
          <div className="w-full max-w-lg rounded-xl border border-tm-border bg-tm-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between"><h3 className="text-lg font-bold text-tm-text-1">New requirement</h3><button onClick={() => setShowNew(false)} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover"><X className="h-5 w-5" /></button></div>
            <div className="space-y-3">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. URU annual club registration" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <div className="grid grid-cols-2 gap-3">
                <div><label className="mb-1 block text-xs text-tm-text-3">Category</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1">{CATEGORIES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}</select>
                </div>
                <div><label className="mb-1 block text-xs text-tm-text-3">Due date</label>
                  <input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
                </div>
              </div>
              <input value={form.responsible} onChange={(e) => setForm({ ...form, responsible: e.target.value })} placeholder="Responsible person (optional)" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Notes (optional)" rows={2} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <button onClick={create} disabled={saving} className="w-full rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90 disabled:opacity-60">{saving ? 'Adding…' : 'Add requirement'}</button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
