'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { FolderArchive, Plus, X, AlertTriangle, CheckCircle2, Archive, Trash2, FileText, Download } from 'lucide-react'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'

interface Doc {
  id: string; title: string; category: string; status: string
  file_name: string | null; url: string | null; notes: string | null; created_at: string
}

const CATEGORIES = [
  { v: 'constitution', l: 'Club constitution' }, { v: 'registration', l: 'Registration' },
  { v: 'correspondence', l: 'Correspondence' }, { v: 'competition', l: 'Competition' },
  { v: 'minutes', l: 'Meeting minutes' }, { v: 'report', l: 'Club report' },
  { v: 'compliance', l: 'Compliance record' }, { v: 'other', l: 'Other' },
]
const label = (v: string) => CATEGORIES.find((c) => c.v === v)?.l || v

export default function DocumentsPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [docs, setDocs] = useState<Doc[]>([])
  const [cat, setCat] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ title: '', category: 'other', notes: '' })
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const url = cat ? `/api/secretariat/documents?category=${cat}` : '/api/secretariat/documents'
      const res = await fetch(url, { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      if (data.migrationRequired) { setMigrationNeeded(true); return }
      setDocs(data.documents || [])
    } finally { setLoading(false) }
  }, [cat])
  useEffect(() => { load() }, [load])

  const create = async () => {
    if (!form.title.trim()) { toast('A title is required', 'error'); return }
    setSaving(true)
    try {
      const fd = new FormData()
      fd.append('title', form.title); fd.append('category', form.category); fd.append('notes', form.notes)
      if (file) fd.append('file', file)
      const res = await fetch('/api/secretariat/documents', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) { toast(data.error || 'Failed', 'error'); return }
      toast('Document added', 'success'); setShowNew(false)
      setForm({ title: '', category: 'other', notes: '' }); setFile(null); load()
    } finally { setSaving(false) }
  }
  const patch = async (id: string, body: any) => {
    const res = await fetch('/api/secretariat/documents', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) })
    if (res.ok) load(); else toast('Update failed', 'error')
  }
  const remove = async (id: string) => {
    if (!(await confirmUser('Delete this document? The stored file is removed too.'))) return
    const res = await fetch(`/api/secretariat/documents?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Deleted', 'success'); load() } else toast('Delete failed', 'error')
  }

  return (
    <Layout pageTitle="Documents">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-tm-text-1"><FolderArchive className="h-6 w-6 text-tm-secondary" /> Documents</h1>
            <p className="text-sm text-tm-text-3">Club constitutions, registration documents, correspondence, minutes, reports and compliance records.</p>
          </div>
          {!denied && <button onClick={() => setShowNew(true)} className="flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90"><Plus className="h-4 w-4" /> Add</button>}
        </div>

        {denied && <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center text-sm text-tm-text-3">This module is for the Secretariat and admins.</div>}
        {migrationNeeded && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" /><span>Run migration <code>082_secretariat.sql</code> to enable document management.</span>
          </div>
        )}

        {!denied && !migrationNeeded && (
          <>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setCat('')} className={`rounded-lg px-3 py-1.5 text-sm ${cat === '' ? 'bg-tm-primary text-tm-on-primary' : 'border border-tm-border text-tm-text-2 hover:bg-tm-surface-hover'}`}>All</button>
              {CATEGORIES.map((c) => <button key={c.v} onClick={() => setCat(c.v)} className={`rounded-lg px-3 py-1.5 text-sm ${cat === c.v ? 'bg-tm-primary text-tm-on-primary' : 'border border-tm-border text-tm-text-2 hover:bg-tm-surface-hover'}`}>{c.l}</button>)}
            </div>

            {loading ? <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
              : docs.length === 0 ? <p className="py-8 text-center text-sm text-tm-text-3">No documents yet.</p>
              : (
                <div className="space-y-2">
                  {docs.map((d) => (
                    <div key={d.id} className="flex items-start justify-between gap-3 rounded-xl border border-tm-border bg-tm-surface p-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <FileText className="h-4 w-4 flex-shrink-0 text-tm-text-3" />
                          <h3 className="font-semibold text-tm-text-1">{d.title}</h3>
                          <span className="rounded-full bg-tm-bg px-2 py-0.5 text-xs font-medium text-tm-text-3">{label(d.category)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${d.status === 'approved' ? 'bg-success/15 text-success' : d.status === 'archived' ? 'bg-tm-bg text-tm-text-3' : 'bg-warning/15 text-warning'}`}>{d.status}</span>
                        </div>
                        {d.notes && <p className="mt-1 text-sm text-tm-text-2">{d.notes}</p>}
                        <p className="mt-1 text-xs text-tm-text-3">{new Date(d.created_at).toLocaleDateString()}{d.file_name ? ` · ${d.file_name}` : ' · no file attached'}</p>
                      </div>
                      <div className="flex flex-shrink-0 items-center gap-1">
                        {d.url && <a href={d.url} target="_blank" rel="noopener noreferrer" title="Open file" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-primary"><Download className="h-4 w-4" /></a>}
                        {d.status !== 'approved' && <button onClick={() => patch(d.id, { status: 'approved' })} title="Approve" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-success"><CheckCircle2 className="h-4 w-4" /></button>}
                        {d.status !== 'archived' && <button onClick={() => patch(d.id, { status: 'archived' })} title="Archive" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><Archive className="h-4 w-4" /></button>}
                        <button onClick={() => remove(d.id)} title="Delete" className="rounded-md p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-[#E05757]"><Trash2 className="h-4 w-4" /></button>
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
            <div className="mb-3 flex items-center justify-between"><h3 className="text-lg font-bold text-tm-text-1">Add document</h3><button onClick={() => setShowNew(false)} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover"><X className="h-5 w-5" /></button></div>
            <div className="space-y-3">
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Document title" className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <div><label className="mb-1 block text-xs text-tm-text-3">Category</label>
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1">{CATEGORIES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}</select>
              </div>
              <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Notes (optional)" rows={2} className="w-full rounded-lg border border-tm-border bg-tm-bg px-3 py-2 text-sm text-tm-text-1" />
              <div>
                <label className="mb-1 block text-xs text-tm-text-3">File (optional — PDF or image, up to 15MB)</label>
                <input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} className="block w-full text-sm text-tm-text-2 file:mr-3 file:rounded-lg file:border-0 file:bg-tm-primary file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-tm-on-primary" />
              </div>
              <button onClick={create} disabled={saving} className="w-full rounded-lg bg-tm-primary px-3 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90 disabled:opacity-60">{saving ? 'Saving…' : 'Add document'}</button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
