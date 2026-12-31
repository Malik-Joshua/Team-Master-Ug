'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Layout from '@/components/Layout'
import { createClient } from '@/lib/supabase/client'
import RefreshButton from '@/components/RefreshButton'
import { Users, X, Plus, ShieldCheck, ArrowRightLeft, FileText, Upload } from 'lucide-react'
import { SQUAD_DEFS } from '@/lib/squads'
import { ALL_AGE_GROUPS } from '@/lib/ageGroups'

interface Assignment { id: string; coach_user_id: string; coach_name: string; age_group: string; gender: string }
interface Coach { user_id: string; name: string; role: string }
interface MoveReq { id: string; player_user_id?: string; player_name: string; from_squad: string | null; to_squad: string | null; status: string; note: string | null; requested_by_name: string; created_at: string; is_minor_move?: boolean; bands_up?: number; override_by_admin?: boolean; override_reason?: string | null; guardian_approved?: boolean; guardian_note?: string | null; has_signed_form?: boolean; needs_admin_override?: boolean }
interface SquadRef { id?: string; age_group: string; gender: string; name: string | null }
interface Player {
  id: string
  user_id?: string
  name: string
  position?: string
  category?: string
  status: string
  profile_picture_url?: string | null
  jersey_number?: number | string | null
  player_number_display?: string | null
  squad_age_group?: string | null
  squad_gender?: string | null
  secondary_squad_age_group?: string | null
  secondary_squad_gender?: string | null
  secondary_squad?: string | null
  roster_only?: boolean
  games_played?: number
  sessions_attended?: number
  sessions_total?: number
  has_legacy?: boolean
}

const roleLabel = (r: string) => (r === 'asst_coach' ? 'Asst. Coach' : 'Coach')
const COACH_ROLES = ['coach', 'asst_coach']

function formatPosition(p?: string) { return p ? p.replace(/_/g, ' ') : 'Position not set' }

// Fitness-style status label for the card (matches the reference "Fit" tile).
function statusLabel(status: string): { text: string; tone: string } {
  const s = (status || '').toLowerCase()
  if (s === 'injured') return { text: 'Injured', tone: 'text-[#E05757]' }
  if (s === 'suspended' || s === 'fired') return { text: s === 'fired' ? 'Released' : 'Suspended', tone: 'text-warning' }
  if (s === 'inactive') return { text: 'Inactive', tone: 'text-tm-text-3' }
  return { text: 'Fit', tone: 'text-success' }
}

// Gender-forgiving squad match, mirroring the roster scoping: a player belongs
// to a squad when the age group matches and their gender is unset or equal.
function squadMatches(p: Player, ageGroup: string, gender: string) {
  // Primary squad.
  if (p.squad_age_group === ageGroup && (p.squad_gender == null || p.squad_gender === gender)) return true
  // Dual registration — also a member of their secondary squad's roster.
  if (p.secondary_squad_age_group === ageGroup && (p.secondary_squad_gender == null || p.secondary_squad_gender === gender)) return true
  return false
}

// True when this is the player's SECONDARY (dual-registered) squad, not primary.
function isSecondarySquad(p: Player, ageGroup: string, gender: string) {
  const primary = p.squad_age_group === ageGroup && (p.squad_gender == null || p.squad_gender === gender)
  return !primary && p.secondary_squad_age_group === ageGroup
}

export default function SquadsPage() {
  const [user, setUser] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [coaches, setCoaches] = useState<Coach[]>([])
  const [mySquads, setMySquads] = useState<SquadRef[]>([])
  const [players, setPlayers] = useState<Player[]>([])
  const [incoming, setIncoming] = useState<MoveReq[]>([])
  const [outgoing, setOutgoing] = useState<MoveReq[]>([])
  // The squad whose players are shown in the card grid ("ageGroup:gender").
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  // Per-squad attendance for the selected squad (requirement 3): attendance
  // scoped to that squad's sessions, keyed by player user_id.
  const [scopedAtt, setScopedAtt] = useState<Record<string, { present: number; total: number }>>({})
  // Per-squad "which coach to add" selection, keyed by "ageGroup:gender".
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Move request (coach only) — the player being moved + target + note.
  const [moveFor, setMoveFor] = useState<Player | null>(null)
  const [guardianFor, setGuardianFor] = useState<any | null>(null)
  const [guardianOk, setGuardianOk] = useState(false)
  const [guardianNote, setGuardianNote] = useState('')
  // Guardian consent form: admin override + signed-form upload.
  const [overrideFor, setOverrideFor] = useState<MoveReq | null>(null)
  const [overrideReason, setOverrideReason] = useState('')
  // Admin authorization of a coach's over-cap (more than one age group) move.
  const [authorizeFor, setAuthorizeFor] = useState<MoveReq | null>(null)
  const [authorizeReason, setAuthorizeReason] = useState('')
  const [consentBusy, setConsentBusy] = useState<string | null>(null)
  const uploadTargetId = useRef<string | null>(null)
  const signedFormInput = useRef<HTMLInputElement | null>(null)
  const [moveTarget, setMoveTarget] = useState<string>('')
  const [moveNote, setMoveNote] = useState<string>('')
  const [moveOverride, setMoveOverride] = useState<string>('')
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveMsg, setMoveMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const isManager = user && (user.role === 'admin' || user.role === 'data_admin')
  const isCoach = user && COACH_ROLES.includes(user.role)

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

    // Players (coach-scoped server-side) — powers the per-squad card grid.
    try {
      const pr = await fetch('/api/admin/players')
      const pd = await pr.json()
      if (pr.ok) setPlayers(pd.players || [])
    } catch { /* ignore */ }

    // Move requests are relevant to both managers and coaches.
    try {
      const mr = await fetch('/api/squad-moves')
      const md = await mr.json()
      if (mr.ok) { setIncoming(md.incoming || []); setOutgoing(md.outgoing || []) }
    } catch { /* ignore */ }

    setLoading(false)
  }, [])

  const decide = async (id: string, action: 'accept' | 'reject' | 'cancel' | 'authorize', extra?: Record<string, any>) => {
    setBusy(id); setError(null)
    try {
      const res = await fetch(`/api/squad-moves/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra || {}) }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to update request')
      setGuardianFor(null); setGuardianOk(false); setGuardianNote('')
      await load()
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  // Generate the pre-filled guardian consent form (opens the PDF to print/send).
  const generateConsentForm = (id: string) => {
    window.open(`/api/squad-moves/${id}/consent-form`, '_blank')
  }

  // Managers pick the signed form file; uploadSignedForm then files + links it.
  const pickSignedForm = (id: string) => {
    uploadTargetId.current = id
    signedFormInput.current?.click()
  }
  const uploadSignedForm = async (file: File) => {
    const id = uploadTargetId.current
    if (!id) return
    setConsentBusy(id); setError(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/squad-moves/${id}/consent-form`, { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Upload failed')
      await load()
    } catch (e: any) { setError(e.message) } finally { setConsentBusy(null); uploadTargetId.current = null }
  }

  const dismiss = async (id: string) => {
    setBusy(id); setError(null)
    try {
      const res = await fetch(`/api/squad-moves/${id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to dismiss request')
      await load()
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  const submitMove = async () => {
    if (!moveFor || !moveTarget) return
    const [to_age_group, to_gender] = moveTarget.split(':')
    setMoveBusy(true); setMoveMsg(null)
    try {
      const res = await fetch('/api/squad-moves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_user_id: moveFor.user_id || moveFor.id, to_age_group, to_gender, note: moveNote || undefined, override_reason: moveOverride || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to request move')
      setMoveMsg({ ok: true, text: data.needsAdminOverride
        ? 'Sent to an admin to authorize — this is more than one age group up. They’ll override it or reject it, then the receiving coach accepts.'
        : 'Move requested — the receiving squad’s coach will accept or reject it.' })
      setMoveTarget(''); setMoveNote(''); setMoveOverride('')
      await load()
    } catch (e: any) {
      setMoveMsg({ ok: false, text: e.message })
    } finally {
      setMoveBusy(false)
    }
  }

  const openMove = (p: Player) => { setMoveFor(p); setMoveTarget(''); setMoveNote(''); setMoveOverride(''); setMoveMsg(null) }

  // How many age groups up the selected target is from the player's current
  // squad — drives the one-group cap note and the admin override field.
  const moveBandsUp = (() => {
    if (!moveFor || !moveTarget) return 0
    const fromIdx = moveFor.squad_age_group ? ALL_AGE_GROUPS.indexOf(moveFor.squad_age_group as any) : -1
    const toIdx = ALL_AGE_GROUPS.indexOf(moveTarget.split(':')[0] as any)
    return fromIdx >= 0 ? Math.max(0, toIdx - fromIdx) : 0
  })()

  useEffect(() => { load() }, [load])

  // When a squad is selected, fetch attendance scoped to that squad's sessions.
  useEffect(() => {
    if (!selectedKey) { setScopedAtt({}); return }
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/admin/players?squad=${encodeURIComponent(selectedKey)}`)
        if (!res.ok) return
        const data = await res.json()
        const map: Record<string, { present: number; total: number }> = {}
        for (const p of data.players || []) {
          if (p.user_id) map[p.user_id] = { present: p.sessions_attended || 0, total: p.sessions_total || 0 }
        }
        if (!cancelled) setScopedAtt(map)
      } catch { /* fall back to global attendance */ }
    })()
    return () => { cancelled = true }
  }, [selectedKey])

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

  // Which squads this user can browse: admins see all, coaches see theirs.
  const browseSquads: SquadRef[] = isManager
    ? SQUAD_DEFS.map((s) => ({ age_group: s.ageGroup, gender: s.gender, name: s.name }))
    : mySquads
  const countFor = (s: SquadRef) => players.filter((p) => squadMatches(p, s.age_group, s.gender)).length
  const selected = selectedKey ? browseSquads.find((s) => `${s.age_group}:${s.gender}` === selectedKey) : null
  const selectedPlayers = selected ? players.filter((p) => squadMatches(p, selected.age_group, selected.gender)) : []

  return (
    <Layout pageTitle="Squads">
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-[20px] font-medium text-tm-text-1">Squads &amp; Coaches</h1>
            <p className="text-[13px] text-tm-text-3">
              {isManager ? 'Assign coaches to squads, then tap a squad to see its players.' : 'Tap a squad to see its players. Request a move to send a player to another squad.'}
            </p>
          </div>
          <RefreshButton onRefresh={load} />
        </div>

        {error && (
          <div className="bg-[#E05757]/10 border border-[#E05757]/30 text-[#E05757] rounded-[6px] px-4 py-3 text-sm">{error}</div>
        )}

        {/* Squad tiles — tap to load that squad's players as cards. */}
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-tm-text-3 mb-3">Squads</h2>
          {browseSquads.length === 0 ? (
            <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-6 text-center">
              <div className="inline-flex items-center justify-center w-14 h-14 bg-tm-surface-hover rounded-full mb-3">
                <Users className="w-7 h-7 text-tm-text-3" />
              </div>
              <h3 className="font-bold text-tm-text-1 mb-1">No squads assigned yet</h3>
              <p className="text-sm text-tm-text-3">An admin assigns you to a squad; it will appear here with its players.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {browseSquads.map((s) => {
                const key = `${s.age_group}:${s.gender}`
                const active = key === selectedKey
                return (
                  <button
                    key={key}
                    onClick={() => setSelectedKey(active ? null : key)}
                    className={`group text-left rounded-card border p-4 transition-all ${active ? 'border-tm-secondary bg-tm-secondary/10 shadow-soft' : 'border-tm-border bg-tm-surface hover:border-tm-secondary/50 hover:bg-tm-surface-hover'}`}
                  >
                    <div className={`inline-flex items-center justify-center w-10 h-10 rounded-full mb-2 ${active ? 'bg-tm-secondary text-tm-on-secondary' : 'bg-tm-secondary/10 text-tm-secondary'}`}>
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <p className="font-bold text-tm-text-1 leading-tight">{s.name}</p>
                    <p className="text-xs text-tm-text-3 mt-0.5">{countFor(s)} player{countFor(s) === 1 ? '' : 's'}</p>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Selected squad's players — the referenced card format. */}
        {selected && (
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-tm-text-1">{selected.name} <span className="text-tm-text-3 font-normal">· {selectedPlayers.length} player{selectedPlayers.length === 1 ? '' : 's'}</span></h2>
              <button onClick={() => setSelectedKey(null)} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1 transition-colors"><X className="w-4 h-4" /></button>
            </div>
            {selectedPlayers.length === 0 ? (
              <p className="text-sm text-tm-text-3 py-6 text-center">No players in this squad yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {selectedPlayers.map((p) => {
                  const st = statusLabel(p.status)
                  // Prefer squad-scoped attendance (this squad's sessions) when loaded.
                  const att = (p.user_id && scopedAtt[p.user_id]) || { present: p.sessions_attended || 0, total: p.sessions_total || 0 }
                  const total = att.total
                  const rate = total > 0 ? Math.round((att.present / total) * 100) : null
                  return (
                    <div key={p.id} className="rounded-card border border-tm-border bg-tm-surface-hover p-4">
                      <div className="flex items-center gap-3">
                        {p.profile_picture_url ? (
                          <img src={p.profile_picture_url} alt={p.name} className="w-14 h-14 rounded-full object-cover flex-shrink-0 border-2 border-tm-secondary/40" />
                        ) : (
                          <div className="w-14 h-14 rounded-full flex items-center justify-center font-bold text-lg flex-shrink-0 bg-tm-secondary/15 text-tm-secondary">
                            {p.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-tm-text-1 truncate">{p.name}</p>
                          <p className="text-xs text-tm-text-3 capitalize truncate">{formatPosition(p.position)}{p.category ? ` • ${p.category}` : ''}</p>
                          <p className="text-xs text-tm-text-3">Jersey: {p.jersey_number != null && p.jersey_number !== '' ? `#${p.jersey_number}` : '—'}{p.player_number_display ? ` · ${p.player_number_display}` : ''}</p>
                          {(isSecondarySquad(p, selected.age_group, selected.gender) || p.roster_only) && (
                            <div className="flex flex-wrap items-center gap-1 mt-1">
                              {isSecondarySquad(p, selected.age_group, selected.gender) && <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-tm-secondary/15 text-tm-secondary" title={`Primary squad: ${p.squad_age_group || '—'}`}>Dual-registered</span>}
                              {p.roster_only && <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-tm-surface text-tm-text-3" title="Roster-only — no login account">No login</span>}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 mt-3">
                        <div className="rounded-lg bg-tm-surface px-2 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wider text-tm-text-3">Status</p>
                          <p className={`text-sm font-bold ${st.tone}`}>{st.text}</p>
                        </div>
                        <div className="rounded-lg bg-tm-surface px-2 py-2 text-center">
                          <p className="text-[10px] uppercase tracking-wider text-tm-text-3">Attend.</p>
                          <p className="text-sm font-bold text-tm-text-1">{rate == null ? '—' : `${rate}%`}</p>
                        </div>
                        <div className="rounded-lg bg-tm-surface px-2 py-2 text-center" title={p.has_legacy ? 'Career caps — includes pre-TeamMaster club history' : undefined}>
                          <p className="text-[10px] uppercase tracking-wider text-tm-text-3">Caps{p.has_legacy ? ' *' : ''}</p>
                          <p className="text-sm font-bold text-tm-text-1">{p.games_played || 0}</p>
                        </div>
                      </div>
                      {(isCoach || isManager) && (
                        <button
                          onClick={() => openMove(p)}
                          className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-secondary/10 hover:text-tm-secondary transition-colors"
                        >
                          <ArrowRightLeft className="w-4 h-4" /> {isCoach ? 'Request move' : 'Override move up'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {selectedPlayers.some((p) => p.has_legacy) && (
              <p className="mt-3 text-xs text-tm-text-3">* Caps include pre-TeamMaster club history, so they match the player&apos;s true career total. Attendance is this season only.</p>
            )}
          </div>
        )}

        {/* Pending move requests — the receiving coach decides. Admins see them read-only. */}
        {incoming.length > 0 && (
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft p-5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-tm-text-3 mb-3">
              {isManager ? 'Pending move requests (coaches decide)' : 'Requests into your squads'} ({incoming.length})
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
                    {(r.is_minor_move || r.override_by_admin || r.needs_admin_override) && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        {r.needs_admin_override && <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E05757]/10 text-[#E05757]" title={r.bands_up ? `${r.bands_up} age groups up` : undefined}>Needs admin authorization{r.bands_up ? ` · ${r.bands_up} age groups up` : ''}</span>}
                        {r.is_minor_move && <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-warning/10 text-warning">Minor · guardian consent needed</span>}
                        {r.is_minor_move && (r.has_signed_form
                          ? <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success/10 text-success">✓ Signed form on file</span>
                          : <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E05757]/10 text-[#E05757]">Awaiting signed form</span>)}
                        {r.override_by_admin && <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-tm-secondary/10 text-tm-secondary" title={r.override_reason || undefined}>Admin override{r.bands_up ? ` · ${r.bands_up} age groups up` : ''}</span>}
                      </div>
                    )}
                    {/* Consent-form actions for a minor's move up (once any over-cap
                        escalation has been authorized). */}
                    {r.is_minor_move && !r.needs_admin_override && (
                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        <button onClick={() => generateConsentForm(r.id)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-tm-secondary hover:underline">
                          <FileText className="w-3 h-3" /> Generate form
                        </button>
                        {(isManager || isCoach) && (
                          <button onClick={() => pickSignedForm(r.id)} disabled={consentBusy === r.id} className="inline-flex items-center gap-1 text-[11px] font-semibold text-tm-text-2 hover:underline disabled:opacity-50">
                            <Upload className="w-3 h-3" /> {consentBusy === r.id ? 'Uploading…' : (r.has_signed_form ? 'Replace signed form' : 'Upload signed form')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {isCoach ? (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={() => (r.is_minor_move ? (setGuardianFor(r), setGuardianOk(false), setGuardianNote('')) : decide(r.id, 'accept'))}
                        disabled={busy === r.id}
                        className="px-3 py-1.5 bg-success text-white rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50"
                      >Accept</button>
                      <button
                        onClick={() => decide(r.id, 'reject')}
                        disabled={busy === r.id}
                        className="px-3 py-1.5 border border-tm-border text-tm-text-1 rounded-[6px] text-sm font-semibold hover:bg-[#E05757]/10 hover:text-[#E05757] transition-colors disabled:opacity-50"
                      >Reject</button>
                    </div>
                  ) : isManager && r.needs_admin_override ? (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={() => { setAuthorizeFor(r); setAuthorizeReason('') }}
                        disabled={busy === r.id}
                        className="px-3 py-1.5 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50"
                      >Authorize &amp; override</button>
                      <button
                        onClick={() => decide(r.id, 'reject')}
                        disabled={busy === r.id}
                        className="px-3 py-1.5 border border-tm-border text-tm-text-1 rounded-[6px] text-sm font-semibold hover:bg-[#E05757]/10 hover:text-[#E05757] transition-colors disabled:opacity-50"
                      >Reject</button>
                    </div>
                  ) : isManager && r.is_minor_move ? (
                    <button
                      onClick={() => { setOverrideFor(r); setOverrideReason('') }}
                      disabled={busy === r.id}
                      className="px-3 py-1.5 border border-tm-secondary/40 text-tm-secondary rounded-[6px] text-sm font-semibold hover:bg-tm-secondary/10 transition-colors disabled:opacity-50 flex-shrink-0"
                    >Override &amp; accept</button>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-warning/10 text-warning flex-shrink-0">Pending</span>
                  )}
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
                      {r.needs_admin_override && r.status === 'pending' && <p className="text-[11px] text-[#E05757] mt-0.5">Awaiting admin authorization ({r.bands_up} age groups up)</p>}
                      {/* The requesting coach's task: attach the guardian consent /
                          requirements for a minor's move up, so an admin can authorise
                          and accept it. Available while the request is still pending. */}
                      {isCoach && r.is_minor_move && r.status === 'pending' && (
                        <div className="mt-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {r.has_signed_form
                              ? <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success/10 text-success">✓ Signed form attached</span>
                              : <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#E05757]/10 text-[#E05757]">Action needed: attach guardian consent</span>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            <button onClick={() => generateConsentForm(r.id)} className="inline-flex items-center gap-1 text-[11px] font-semibold text-tm-secondary hover:underline">
                              <FileText className="w-3 h-3" /> Generate form
                            </button>
                            <button onClick={() => pickSignedForm(r.id)} disabled={consentBusy === r.id} className="inline-flex items-center gap-1 text-[11px] font-semibold text-tm-text-2 hover:underline disabled:opacity-50">
                              <Upload className="w-3 h-3" /> {consentBusy === r.id ? 'Uploading…' : (r.has_signed_form ? 'Replace signed form' : 'Upload signed form')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize flex-shrink-0 ${tone}`}>{r.status}</span>
                    {isCoach && r.status === 'pending' && (
                      <button
                        onClick={() => decide(r.id, 'cancel')}
                        disabled={busy === r.id}
                        className="text-xs text-tm-text-3 underline decoration-dotted hover:text-tm-text-1 flex-shrink-0 disabled:opacity-50"
                      >Cancel</button>
                    )}
                    {r.status !== 'pending' && (
                      <button
                        onClick={() => dismiss(r.id)}
                        disabled={busy === r.id}
                        title="Dismiss"
                        className="p-1 rounded-full text-tm-text-3 hover:bg-[#E05757]/15 hover:text-[#E05757] transition-colors flex-shrink-0 disabled:opacity-50"
                      ><X className="w-3.5 h-3.5" /></button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Admin view — manage each squad's coaches */}
        {isManager && (
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-tm-text-3 mb-3">Manage coaches</h2>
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
          </div>
        )}
      </div>

      {/* Move request modal (coach only) */}
      {moveFor && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setMoveFor(null)}>
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-tm-text-1">Move {moveFor.name}</h3>
              <button onClick={() => setMoveFor(null)} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><X className="w-4 h-4" /></button>
            </div>
            {moveMsg && (
              <div className={`mb-3 text-xs rounded-[6px] px-3 py-2 ${moveMsg.ok ? 'bg-success/10 text-success' : 'bg-[#E05757]/10 text-[#E05757]'}`}>{moveMsg.text}</div>
            )}
            {!moveMsg?.ok && (
              <>
                <label className="block text-sm font-semibold text-tm-text-1 mb-1">Target squad</label>
                <select value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)} className="tm-input w-full text-sm mb-3">
                  <option value="">Choose a squad…</option>
                  {SQUAD_DEFS.filter((sq) => `${sq.ageGroup}:${sq.gender}` !== `${moveFor.squad_age_group}:${moveFor.squad_gender}`).map((sq) => (
                    <option key={sq.name} value={`${sq.ageGroup}:${sq.gender}`}>{sq.name}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={moveNote}
                  onChange={(e) => setMoveNote(e.target.value)}
                  placeholder="Optional note for the receiving coach"
                  className="tm-input w-full text-sm mb-3"
                />
                {/* One-group-up cap. A coach's bigger jump is escalated to an admin
                    to authorize; admins may override directly with a reason. */}
                {moveBandsUp > 1 && isCoach && (
                  <div className="mb-3 text-xs rounded-[6px] px-3 py-2 bg-warning/10 text-warning">
                    That’s {moveBandsUp} age groups up — above the one-group cap. Submitting sends this to an admin to authorize (override) or reject. You don’t need to chase them down.
                  </div>
                )}
                {moveBandsUp > 1 && isManager && (
                  <div className="mb-3">
                    <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">Override reason (required for a jump of {moveBandsUp} age groups)</label>
                    <input value={moveOverride} onChange={(e) => setMoveOverride(e.target.value)} placeholder="Why this player should play more than one group up" className="tm-input w-full text-sm" />
                  </div>
                )}
                {isManager && moveBandsUp <= 1 && moveTarget && (
                  <div className="mb-3 text-xs rounded-[6px] px-3 py-2 bg-tm-surface-hover text-tm-text-3">An admin override is only for a jump of more than one age group. For an ordinary move, the squad’s coach requests it.</div>
                )}
                <div className="flex justify-end gap-2">
                  <button onClick={() => setMoveFor(null)} className="px-4 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">Cancel</button>
                  <button
                    onClick={submitMove}
                    disabled={!moveTarget || moveBusy || (isManager && (moveBandsUp <= 1 || !moveOverride.trim()))}
                    className="px-4 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >{moveBusy ? 'Requesting…' : isManager ? 'Override & request' : (isCoach && moveBandsUp > 1) ? 'Send to admin' : 'Request move'}</button>
                </div>
              </>
            )}
            {moveMsg?.ok && (
              <div className="flex justify-end">
                <button onClick={() => setMoveFor(null)} className="px-4 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors">Done</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Guardian sign-off before accepting a MINOR's move up an age group. */}
      {guardianFor && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setGuardianFor(null)}>
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-5 border-b border-tm-border">
              <h3 className="font-bold text-tm-text-1">Guardian sign-off</h3>
              <button onClick={() => setGuardianFor(null)} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-tm-text-2">
                <span className="font-semibold text-tm-text-1">{guardianFor.player_name}</span> is a minor moving up to <span className="font-semibold text-tm-secondary">{guardianFor.to_squad}</span>. A <span className="font-semibold">signed guardian consent form</span> must be on file before a minor plays up an age group.
              </p>
              {guardianFor.has_signed_form ? (
                <div className="text-xs rounded-[6px] px-3 py-2 bg-success/10 text-success font-semibold">✓ A signed guardian consent form is attached to this request.</div>
              ) : (
                <div className="text-xs rounded-[6px] px-3 py-2 bg-[#E05757]/10 text-[#E05757]">
                  No signed form is attached yet. Ask the Data Admin to generate the form, have the guardian sign it, and upload it before you can accept.
                  <button onClick={() => generateConsentForm(guardianFor.id)} className="ml-1 underline font-semibold">Generate form</button>
                </div>
              )}
              <label className="flex items-start gap-2 text-sm text-tm-text-1 cursor-pointer">
                <input type="checkbox" checked={guardianOk} onChange={(e) => setGuardianOk(e.target.checked)} className="mt-0.5" disabled={!guardianFor.has_signed_form} />
                <span>I confirm the signed guardian consent form is on file for this move.</span>
              </label>
              <div>
                <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">Reference / note (optional)</label>
                <input value={guardianNote} onChange={(e) => setGuardianNote(e.target.value)} placeholder="e.g. signed 12 Jan, uploaded by team manager" className="tm-input w-full text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button onClick={() => setGuardianFor(null)} className="px-4 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">Cancel</button>
                <button
                  disabled={!guardianOk || !guardianFor.has_signed_form || busy === guardianFor.id}
                  onClick={() => decide(guardianFor.id, 'accept', { guardian_approved: true, guardian_note: guardianNote || undefined })}
                  className="px-4 py-2 bg-success text-white rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >{busy === guardianFor.id ? 'Accepting…' : 'Confirm & accept'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden input for uploading a signed consent form (managers). */}
      <input
        ref={signedFormInput}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadSignedForm(f); e.target.value = '' }}
      />

      {/* Admin override — accept a minor's move up without a signed form, with a reason. */}
      {overrideFor && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setOverrideFor(null)}>
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-5 border-b border-tm-border">
              <h3 className="font-bold text-tm-text-1">Override &amp; accept</h3>
              <button onClick={() => setOverrideFor(null)} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-tm-text-2">
                You are accepting <span className="font-semibold text-tm-text-1">{overrideFor.player_name}</span>&rsquo;s move up to <span className="font-semibold text-tm-secondary">{overrideFor.to_squad}</span> {overrideFor.has_signed_form ? 'as an admin.' : 'without a signed guardian consent form on file.'} This override is recorded against your name.
              </p>
              <div>
                <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">Reason for override</label>
                <input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="e.g. verbal guardian approval confirmed, form to follow" className="tm-input w-full text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button onClick={() => setOverrideFor(null)} className="px-4 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">Cancel</button>
                <button
                  disabled={!overrideReason.trim() || busy === overrideFor.id}
                  onClick={() => { const id = overrideFor.id; decide(id, 'accept', { guardian_override_reason: overrideReason.trim() }).then(() => setOverrideFor(null)) }}
                  className="px-4 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >{busy === overrideFor.id ? 'Accepting…' : 'Override & accept'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin authorization — clear a coach's over-cap (more than one age group) move. */}
      {authorizeFor && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setAuthorizeFor(null)}>
          <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-5 border-b border-tm-border">
              <h3 className="font-bold text-tm-text-1">Authorize &amp; override</h3>
              <button onClick={() => setAuthorizeFor(null)} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-tm-text-2">
                A coach asked to move <span className="font-semibold text-tm-text-1">{authorizeFor.player_name}</span> up to <span className="font-semibold text-tm-secondary">{authorizeFor.to_squad}</span> — that’s {authorizeFor.bands_up} age groups up, above the one-group cap. Authorizing records the override against your name and sends it to the receiving coach to accept{authorizeFor.is_minor_move ? ', with a signed guardian consent form required (a minor moving up)' : ''}.
              </p>
              <div>
                <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">Reason for override</label>
                <input value={authorizeReason} onChange={(e) => setAuthorizeReason(e.target.value)} placeholder="e.g. exceptional talent, assessed and cleared by coaching staff" className="tm-input w-full text-sm" />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button onClick={() => setAuthorizeFor(null)} className="px-4 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">Cancel</button>
                <button
                  disabled={!authorizeReason.trim() || busy === authorizeFor.id}
                  onClick={() => { const id = authorizeFor.id; decide(id, 'authorize', { override_reason: authorizeReason.trim() }).then(() => setAuthorizeFor(null)) }}
                  className="px-4 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >{busy === authorizeFor.id ? 'Authorizing…' : 'Authorize & override'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
