'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { createClient } from '@/lib/supabase/client'
import RefreshButton from '@/components/RefreshButton'
import { Users, X, Plus, ShieldCheck } from 'lucide-react'
import { SQUAD_DEFS } from '@/lib/squads'

interface Assignment { id: string; coach_user_id: string; coach_name: string; age_group: string; gender: string }
interface Coach { user_id: string; name: string; role: string }
interface MoveReq { id: string; player_name: string; from_squad: string | null; to_squad: string | null; status: string; note: string | null; requested_by_name: string; created_at: string }

const roleLabel = (r: string) => (r === 'asst_coach' ? 'Asst. Coach' : 'Coach')

export default function SquadsPage() {
  const [user, setUser] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [coaches, setCoaches] = useState<Coach[]>([])
  const [mySquads, setMySquads] = useState<{ id: string; name: string | null }[]>([])
  const [incoming, setIncoming] = useState<MoveReq[]>([])
  const [outgoing, setOutgoing] = useState<MoveReq[]>([])
  // Per-squad "which coach to add" selection, keyed by "ageGroup:gender".
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const isManager = user && (user.role === 'admin' || user.role === 'data_admin')

  const load = useCallback(async () => {
    const supabase = createClient()
    const { data: { user: authUser } } = await supabase.auth.getUser()
    if (!authUser) { setLoading(false); return }
    const { data: profile } = await supabase.from('user_profiles').select('*').eq('user_id', authUser.id).single()
    setUser(profile)

    if (profile && (profile.role === 'admin' || profile.role === 'data_admin')) {
      try {
        const res = await fetch('/api/admin/squad-coaches')
        const data = await res.json()
        if (!res.ok) { setError(data.error || 'Failed to load squads'); }
        else { setAssignments(data.assignments || []); setCoaches(data.coaches || []) }
      } catch { setError('Failed to load squads') }
    } else {
      try {
        const res = await fetch('/api/my-squads')
        const data = await res.json()
        if (res.ok) setMySquads(data.squads || [])
      } catch { /* ignore */ }
    }

    // Move requests are relevant to both managers and coaches.
    try {
      const mr = await fetch('/api/squad-moves')
      const md = await mr.json()
      if (mr.ok) { setIncoming(md.incoming || []); setOutgoing(md.outgoing || []) }
    } catch { /* ignore */ }

    setLoading(false)
  }, [])

  const decide = async (id: string, action: 'accept' | 'reject' | 'cancel') => {
    setBusy(id); setError(null)
    try {
      const res = await fetch(`/api/squad-moves/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to update request')
      await load()
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  useEffect(() => { load() }, [load])

  const assignmentsFor = (ageGroup: string, gender: string) =>
    assignments.filter((a) => a.age_group === ageGroup && a.gender === gender)

  const assign = async (ageGroup: string, gender: string) => {
    const key = `${ageGroup}:${gender}`
    const coach_user_id = pick[key]
    if (!coach_user_id) return
    setBusy(key); setError(null)
    try {
      const res = await fetch('/api/admin/squad-coaches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coach_user_id, age_group: ageGroup, gender }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to assign coach')
      setPick((p) => ({ ...p, [key]: '' }))
      await load()
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  const drop = async (id: string) => {
    setBusy(id); setError(null)
    try {
      const res = await fetch(`/api/admin/squad-coaches?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to remove coach')
      await load()
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  if (loading) {
    return (
      <Layout pageTitle="Squads">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary" />
        </div>
      </Layout>
    )
  }
  if (!user) return null

  return (
    <Layout pageTitle="Squads">
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-[20px] font-medium text-tm-text-1">Squads &amp; Coaches</h1>
            <p className="text-[13px] text-tm-text-3">
              {isManager ? 'Assign coaches to squads. A coach only sees the players in the squads they are assigned to.' : 'The squads you coach.'}
            </p>
          </div>
          <RefreshButton onRefresh={load} />
        </div>

        {error && (
          <div className="bg-[#E05757]/10 border border-[#E05757]/30 text-[#E05757] rounded-[6px] px-4 py-3 text-sm">{error}</div>
        )}

        {/* Pending move requests — the receiving coach (or admin) decides. */}
        {incoming.length > 0 && (
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-tm-text-3 mb-3">
              {isManager ? 'Pending move requests' : 'Requests into your squads'} ({incoming.length})
            </h2>
            <div className="space-y-2">
              {incoming.map((r) => (
                <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-lg bg-tm-surface-hover">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-tm-text-1">
                      <span className="font-semibold">{r.player_name}</span>
                      <span className="text-tm-text-3"> — {r.from_squad || '—'} </span>
                      <span className="text-tm-secondary font-semibold">→ {r.to_squad}</span>
                    </p>
                    <p className="text-xs text-tm-text-3">Requested by {r.requested_by_name}{r.note ? ` · “${r.note}”` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={() => decide(r.id, 'accept')}
                      disabled={busy === r.id}
                      className="px-3 py-1.5 bg-success text-white rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50"
                    >Accept</button>
                    <button
                      onClick={() => decide(r.id, 'reject')}
                      disabled={busy === r.id}
                      className="px-3 py-1.5 border border-tm-border text-tm-text-1 rounded-[6px] text-sm font-semibold hover:bg-[#E05757]/10 hover:text-[#E05757] transition-colors disabled:opacity-50"
                    >Reject</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {outgoing.length > 0 && (
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-tm-text-3 mb-3">
              {isManager ? 'Recent decisions' : 'Your requests'}
            </h2>
            <div className="space-y-2">
              {outgoing.map((r) => {
                const tone = r.status === 'accepted' ? 'bg-success/10 text-success'
                  : r.status === 'rejected' ? 'bg-[#E05757]/10 text-[#E05757]'
                  : r.status === 'pending' ? 'bg-warning/10 text-warning'
                  : 'bg-tm-surface-hover text-tm-text-3'
                return (
                  <div key={r.id} className="flex items-center gap-3 p-3 rounded-lg bg-tm-surface-hover">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-tm-text-1">
                        <span className="font-semibold">{r.player_name}</span>
                        <span className="text-tm-text-3"> — {r.from_squad || '—'} </span>
                        <span className="text-tm-secondary font-semibold">→ {r.to_squad}</span>
                      </p>
                      {!isManager && <p className="text-xs text-tm-text-3">Requested by {r.requested_by_name}</p>}
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize flex-shrink-0 ${tone}`}>{r.status}</span>
                    {r.status === 'pending' && (
                      <button
                        onClick={() => decide(r.id, 'cancel')}
                        disabled={busy === r.id}
                        className="text-xs text-tm-text-3 underline decoration-dotted hover:text-tm-text-1 flex-shrink-0 disabled:opacity-50"
                      >Cancel</button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Coach view — read-only list of their squads */}
        {!isManager && (
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-6">
            {mySquads.length === 0 ? (
              <div className="text-center py-10">
                <div className="inline-flex items-center justify-center w-16 h-16 bg-tm-surface-hover rounded-full mb-3">
                  <Users className="w-8 h-8 text-tm-text-3" />
                </div>
                <h3 className="font-bold text-tm-text-1 mb-1">No squads assigned yet</h3>
                <p className="text-sm text-tm-text-3">An admin assigns you to a squad; it will appear here and your roster will scope to it.</p>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {mySquads.map((s) => (
                  <span key={s.id} className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-tm-secondary/10 text-tm-secondary font-semibold text-sm">
                    <ShieldCheck className="w-4 h-4" /> {s.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Admin view — manage each squad's coaches */}
        {isManager && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {SQUAD_DEFS.map((sq) => {
              const key = `${sq.ageGroup}:${sq.gender}`
              const rows = assignmentsFor(sq.ageGroup, sq.gender)
              const assignedIds = new Set(rows.map((r) => r.coach_user_id))
              const available = coaches.filter((c) => !assignedIds.has(c.user_id))
              return (
                <div key={key} className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-5">
                  <h3 className="font-bold text-tm-text-1 mb-3">{sq.name}</h3>

                  <div className="flex flex-wrap gap-2 mb-4 min-h-[2rem]">
                    {rows.length === 0 ? (
                      <span className="text-sm text-tm-text-3">No coach assigned</span>
                    ) : (
                      rows.map((r) => (
                        <span key={r.id} className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-tm-secondary/10 text-tm-secondary text-sm font-medium">
                          {r.coach_name}
                          <button
                            onClick={() => drop(r.id)}
                            disabled={busy === r.id}
                            title={`Remove ${r.coach_name}`}
                            className="p-0.5 rounded-full hover:bg-[#E05757]/15 hover:text-[#E05757] transition-colors disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={pick[key] || ''}
                      onChange={(e) => setPick((p) => ({ ...p, [key]: e.target.value }))}
                      className="tm-input flex-1 text-sm"
                    >
                      <option value="">Add a coach…</option>
                      {available.map((c) => (
                        <option key={c.user_id} value={c.user_id}>{c.name} ({roleLabel(c.role)})</option>
                      ))}
                    </select>
                    <button
                      onClick={() => assign(sq.ageGroup, sq.gender)}
                      disabled={!pick[key] || busy === key}
                      className="inline-flex items-center gap-1 px-3 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Plus className="w-4 h-4" /> Add
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Layout>
  )
}
