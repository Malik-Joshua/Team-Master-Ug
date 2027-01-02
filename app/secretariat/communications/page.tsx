'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { Megaphone, Plus, Pin, Archive, Trash2, X, AlertTriangle } from 'lucide-react'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

interface Announcement {
  id: string; title: string; body: string; audience: string; category: string
  pinned: boolean; created_at: string; archived_at: string | null
}

const AUDIENCES = [
  { v: 'club_wide', l: 'Club-wide' }, { v: 'players', l: 'Players' }, { v: 'staff', l: 'Staff' },
  { v: 'coaches', l: 'Coaches' }, { v: 'committee', l: 'Committee' }, { v: 'federation', l: 'Federation / League' },
]
const CATEGORIES = [
  { v: 'announcement', l: 'Announcement' }, { v: 'notification', l: 'Notification' },
  { v: 'correspondence', l: 'Official correspondence' }, { v: 'federation', l: 'Federation / league' },
  { v: 'meeting_invite', l: 'Meeting invitation' },
]
const label = (arr: { v: string; l: string }[], v: string) => arr.find((x) => x.v === v)?.l || v

export default function CommunicationsPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [items, setItems] = useState<Announcement[]>([])
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ title: '', body: '', audience: 'club_wide', category: 'announcement', pinned: false })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/secretariat/announcements', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      if (data.migrationRequired) { setMigrationNeeded(true); return }
      setItems(data.announcements || [])
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    if (!form.title.trim()) { toast('A title is required', 'error'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/secretariat/announcements', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) { toast(data.error || 'Failed', 'error'); return }
      toast('Communication posted', 'success')
      setShowNew(false); setForm({ title: '', body: '', audience: 'club_wide', category: 'announcement', pinned: false })
      load()
    } finally { setSaving(false) }
  }

  const patch = async (id: string, body: any) => {
    const res = await fetch('/api/secretariat/announcements', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }),
    })
    if (res.ok) load(); else toast('Update failed', 'error')
  }
  const remove = async (id: string) => {
    if (!(await confirmUser('Delete this communication?'))) return
    const res = await fetch(`/api/secretariat/announcements?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Deleted', 'success'); load() } else toast('Delete failed', 'error')
  }

  return (
    <Layout pageTitle="Communications">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-tm-text-1"><Megaphone className="h-6 w-6 text-tm-secondary" /> Communications</h1>
            <p className="text-sm text-tm-text-3">Club announcements, notifications, official correspondence and federation/league communications.</p>
          </div>
          {!denied && <button onClick={() => setShowNew(true)} className="flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90"><Plus className="h-4 w-4" /> New</button>}
        </div>

        {denied && <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center text-sm text-tm-text-3">This module is for the Secretariat and admins.</div>}
        {migrationNeeded && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" /><span>Run migration <code>082_secretariat.sql</code> to enable communications.</span>
          </div>
        )}

        {!denied && !migrationNeeded && (loading ? (
          <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-tm-text-3">No communications yet.</p>
        ) : (
          <div className="space-y-2">
            {items.map((a) => (
              <div key={a.id} className={`rounded-xl border bg-tm-surface p-4 ${a.pinned ? 'border-tm-primary/50' : 'border-tm-border'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {a.pinned && <Pin className="h-3.5 w-3.5 text-tm-primary" />}
                      <h3 className="font-semibold text-tm-text-1">{a.title}</h3>
                      <span className="rounded-full bg-tm-secondary/15 px-2 py-0.5 text-xs font-medium text-tm-secondary">{label(CATEGORIES, a.category)}</span>
                      <span className="rounded-full bg-tm-bg px-2 py-0.5 text-xs font-medium text-tm-text-3">{label(AUDIENCES, a.audience)}</span>
                    </div>
                    {a.body && <p className="mt-1.5 whitespace-pre-wrap text-sm text-tm-text-2">{a.body}</p>}
                    <p className="mt-1.5 text-xs text-tm-text-3">{new Date(a.created_at).toLocaleString()}</p>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-1">
                    <button onClick={() => patch(a.id, { pinned: !a.pinned })} title={a.pinned ? 'Unpin' : 'Pin'} className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-primary"><Pin className="h-4 w-4" /></button>
                    <button onClick={() => patch(a.id, { archived: true })} title="Archive" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><Archive className="h-4 w-4" /></button>
                    <button onClick={() => remove(a.id)} title="Delete" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-[#E05757]"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setShowNew(false)}>
          <div className="w-full max-w-lg rounded-xl border border-tm-border bg-tm-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-lg font-bold text-tm-text-1">New communication</h3>
              <button onClick={() => setShowNew(false)} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-3">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Message…" rows={4} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-tm-text-3">Category</label>
                  <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1">
                    {CATEGORIES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-tm-text-3">Audience</label>
                  <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1">
                    {AUDIENCES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-tm-text-2"><input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} /> Pin to top</label>
              <button onClick={create} disabled={saving} className="w-full rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90 disabled:opacity-60">{saving ? 'Posting…' : 'Post communication'}</button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
