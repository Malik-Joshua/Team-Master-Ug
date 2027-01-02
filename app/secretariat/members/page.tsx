'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import Link from 'next/link'
import { Users, Search, ClipboardList, CheckCircle2, AlertCircle } from 'lucide-react'

interface Member {
  user_id: string; name: string; email: string; role: string; status: string
  phone: string | null; squad: string | null; registration: 'complete' | 'pending' | 'n/a'
  docs: { verified: number; pending: number; rejected: number } | null; joined: string
}
interface Summary { total: number; players: number; staff: number; pendingRegistration: number }

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin', coach: 'Coach', asst_coach: 'Asst Coach', sc_coach: 'S&C Coach',
  data_admin: 'Team Manager', finance_admin: 'Finance', physio: 'Physio',
  club_captain: 'Club Captain', secretariat: 'Secretariat', player: 'Player',
}

export default function MembersPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'players' | 'staff' | 'pending'>('all')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/secretariat/members', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      setMembers(data.members || [])
      setSummary(data.summary || null)
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const filtered = members.filter((m) => {
    if (q && !m.name.toLowerCase().includes(q.toLowerCase()) && !(m.email || '').toLowerCase().includes(q.toLowerCase())) return false
    if (filter === 'players') return m.role === 'player'
    if (filter === 'staff') return m.role !== 'player'
    if (filter === 'pending') return m.registration === 'pending'
    return true
  })

  return (
    <Layout pageTitle="Members">
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold text-tm-text-1"><ClipboardList className="h-6 w-6 text-tm-secondary" /> Membership</h1>
            <p className="text-sm text-tm-text-3">Registered players, coaches, staff and club members, with registration status.</p>
          </div>
          <Link href="/staff" className="flex-shrink-0 rounded-lg border border-tm-border px-3 py-2 text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover">Manage staff</Link>
        </div>

        {denied && <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center text-sm text-tm-text-3">This module is for the Secretariat and admins.</div>}

        {!denied && (
          <>
            {summary && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Total</p><p className="text-xl font-bold text-tm-text-1">{summary.total}</p></div>
                <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Players</p><p className="text-xl font-bold text-tm-text-1">{summary.players}</p></div>
                <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Staff</p><p className="text-xl font-bold text-tm-text-1">{summary.staff}</p></div>
                <div className="rounded-lg border border-tm-border bg-tm-surface p-3"><p className="text-xs text-tm-text-3">Pending reg.</p><p className="text-xl font-bold text-warning">{summary.pendingRegistration}</p></div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tm-text-3" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email…" className="w-full rounded-lg border border-tm-border bg-tm-surface py-2 pl-9 pr-3 text-sm text-tm-text-1" />
              </div>
              {(['all', 'players', 'staff', 'pending'] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-3 py-2 text-sm font-medium ${filter === f ? 'bg-tm-primary text-tm-on-primary' : 'border border-tm-border text-tm-text-2 hover:bg-tm-surface-hover'}`}>
                  {f === 'all' ? 'All' : f === 'players' ? 'Players' : f === 'staff' ? 'Staff' : 'Pending'}
                </button>
              ))}
            </div>

            {loading ? <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
              : filtered.length === 0 ? <p className="py-8 text-center text-sm text-tm-text-3">No members match.</p>
              : (
                <div className="overflow-x-auto rounded-xl border border-tm-border">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-tm-surface text-left text-xs uppercase text-tm-text-3">
                      <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Squad</th><th className="px-3 py-2">Contact</th><th className="px-3 py-2">Registration</th></tr>
                    </thead>
                    <tbody className="divide-y divide-tm-border">
                      {filtered.map((m) => (
                        <tr key={m.user_id} className="bg-tm-bg">
                          <td className="px-3 py-2">
                            <p className="font-medium text-tm-text-1">{m.name}</p>
                            {m.status !== 'active' && <span className="text-xs text-warning">{m.status}</span>}
                          </td>
                          <td className="px-3 py-2"><span className="rounded-full bg-tm-secondary/15 px-2 py-0.5 text-xs font-medium text-tm-secondary">{ROLE_LABELS[m.role] || m.role}</span></td>
                          <td className="px-3 py-2 text-tm-text-2">{m.squad || '—'}</td>
                          <td className="px-3 py-2 text-tm-text-3">{m.email || m.phone || '—'}</td>
                          <td className="px-3 py-2">
                            {m.registration === 'complete' ? <span className="flex items-center gap-1 text-success"><CheckCircle2 className="h-3.5 w-3.5" /> Complete</span>
                              : m.registration === 'pending' ? <span className="flex items-center gap-1 text-warning"><AlertCircle className="h-3.5 w-3.5" /> Pending{m.docs && m.docs.pending > 0 ? ` · ${m.docs.pending} doc${m.docs.pending > 1 ? 's' : ''}` : ''}</span>
                              : <span className="text-tm-text-3">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </>
        )}
      </div>
    </Layout>
  )
}
