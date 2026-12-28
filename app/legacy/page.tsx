'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui'
import { toast } from '@/lib/toast'
import { confirmUser } from '@/lib/confirm'
import { seasonSpanLabel, getCurrentSeasonYear, getActiveSeasonYear } from '@/lib/season'
import LegacyImportModal from '@/components/LegacyImportModal'
import LegacyScanModal from '@/components/LegacyScanModal'
import { History, Trophy, Users, Save, Trash2, Pencil, X, AlertTriangle, Archive, Upload, ScanLine, CalendarDays, Link2 as LinkIcon, Eye, Search } from 'lucide-react'

interface PlayerOption { user_id: string; name: string; player_number_display?: string | null }
interface PlayerRow {
  id: string; player_id: string | null; player_name: string; season_year: number
  caps: number; tries: number; tackles_made: number; minutes_played: number; ball_carries: number
  yellow_cards: number; red_cards: number; points: number; training_sessions: number; training_present: number
  notes: string | null
}
interface ClubRow {
  id: string; season_year: number; played: number; won: number; drawn: number; lost: number
  points_for: number; points_against: number; tries_for: number; tries_against: number
  honours: string | null; notes: string | null
}
interface MatchRow {
  id: string; match_date: string; opponent: string; tournament_type: string; venue: string | null
  result: string | null; score_our_team: number; score_opponent: number; season_year: number | null; notes: string | null
}

type Tab = 'players' | 'club' | 'fixtures'

const TOURNAMENT_OPTS = [
  { value: 'league', label: 'League' },
  { value: 'uganda_cup', label: 'Uganda Cup' },
  { value: 'sevens', label: 'Sevens' },
  { value: 'friendly', label: 'Friendly' },
]
const RESULT_OPTS = [
  { value: '', label: '—' },
  { value: 'win', label: 'Win' },
  { value: 'loss', label: 'Loss' },
  { value: 'draw', label: 'Draw' },
]

const PLAYER_METRICS: { key: keyof PlayerRow; label: string }[] = [
  { key: 'caps', label: 'Caps' },
  { key: 'tries', label: 'Tries' },
  { key: 'tackles_made', label: 'Tackles' },
  { key: 'minutes_played', label: 'Minutes' },
  { key: 'ball_carries', label: 'Carries' },
  { key: 'points', label: 'Points' },
  { key: 'yellow_cards', label: 'Yellow cards' },
  { key: 'red_cards', label: 'Red cards' },
  { key: 'training_sessions', label: 'Training sessions' },
  { key: 'training_present', label: 'Sessions attended' },
]

const CLUB_METRICS: { key: keyof ClubRow; label: string }[] = [
  { key: 'played', label: 'Played' },
  { key: 'won', label: 'Won' },
  { key: 'drawn', label: 'Drawn' },
  { key: 'lost', label: 'Lost' },
  { key: 'points_for', label: 'Points for' },
  { key: 'points_against', label: 'Points against' },
  { key: 'tries_for', label: 'Tries for' },
  { key: 'tries_against', label: 'Tries against' },
]

const emptyPlayerForm = (season: number) => ({
  id: '', player_id: '', player_name: '', season_year: season,
  caps: 0, tries: 0, tackles_made: 0, minutes_played: 0, ball_carries: 0,
  yellow_cards: 0, red_cards: 0, points: 0, training_sessions: 0, training_present: 0, notes: '',
})
const emptyClubForm = (season: number) => ({
  id: '', season_year: season, played: 0, won: 0, drawn: 0, lost: 0,
  points_for: 0, points_against: 0, tries_for: 0, tries_against: 0, honours: '', notes: '',
})
const emptyMatchForm = (season: number) => ({
  id: '', match_date: '', opponent: '', tournament_type: 'league', venue: '',
  result: '', score_our_team: 0, score_opponent: 0, season_year: season, notes: '',
})

const inputCls = 'w-full rounded-[6px] bg-tm-surface border border-tm-border px-3 py-2 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none'
const labelCls = 'block text-xs font-semibold text-tm-text-3 uppercase mb-1'

export default function LegacyDataPage() {
  const [user, setUser] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<Tab>('players')
  const [seasonMonth, setSeasonMonth] = useState<string | null>(null)
  const [currentSeasonYear, setCurrentSeasonYear] = useState<number | null>(null)
  const [activeSeason, setActiveSeason] = useState<number>(getCurrentSeasonYear(null) - 1)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  // Completed-TeamMaster-season history (rollover snapshots + real fixtures) for
  // the selected season — distinct from the manually-entered legacy rows.
  const [history, setHistory] = useState<{ clubSnapshot: any; playerSnapshots: any[]; fixtures: any[] } | null>(null)

  const [players, setPlayers] = useState<PlayerOption[]>([])
  const [playerRows, setPlayerRows] = useState<PlayerRow[]>([])
  const [clubRows, setClubRows] = useState<ClubRow[]>([])
  const [matchRows, setMatchRows] = useState<MatchRow[]>([])

  const [pForm, setPForm] = useState(emptyPlayerForm(activeSeason))
  const [cForm, setCForm] = useState(emptyClubForm(activeSeason))
  const [mForm, setMForm] = useState(emptyMatchForm(activeSeason))
  const [savingP, setSavingP] = useState(false)
  const [savingC, setSavingC] = useState(false)
  const [savingM, setSavingM] = useState(false)
  const [linkPreview, setLinkPreview] = useState<{ liveCaps: number; legacyCaps: number } | null>(null)
  const [linkingRow, setLinkingRow] = useState<PlayerRow | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [showScan, setShowScan] = useState(false)

  // Data Admin enters/edits; Admin + coaches view only.
  const canWrite = user && user.role === 'data_admin'
  const canView = user && ['admin', 'data_admin', 'coach', 'asst_coach'].includes(user.role)
  const isCoach = user && (user.role === 'coach' || user.role === 'asst_coach')
  const [search, setSearch] = useState('')

  // Season options: PAST seasons only (strictly before the live season), newest
  // first. Legacy never describes the current/live season — TeamMaster tracks
  // it. "Live" follows the admin-set (rolled-over) season, so a season becomes
  // selectable here the moment it's rolled over.
  const liveSeason = getActiveSeasonYear(currentSeasonYear, seasonMonth)
  const seasonYears: number[] = []
  for (let y = liveSeason - 1; y >= liveSeason - 15; y--) seasonYears.push(y)

  // Search-within-category (the tabs are the categories).
  const sq = search.trim().toLowerCase()
  const playerRowsF = sq ? playerRows.filter((r) => r.player_name.toLowerCase().includes(sq)) : playerRows
  const clubRowsF = sq ? clubRows.filter((r) => seasonSpanLabel(seasonMonth, r.season_year).toLowerCase().includes(sq) || (r.honours || '').toLowerCase().includes(sq)) : clubRows
  const matchRowsF = sq ? matchRows.filter((r) => r.opponent.toLowerCase().includes(sq) || (r.tournament_type || '').replace('_', ' ').toLowerCase().includes(sq)) : matchRows

  const loadRows = useCallback(async () => {
    const [pRes, cRes, mRes] = await Promise.all([
      fetch('/api/legacy/player-stats').then((r) => r.json()).catch(() => ({ rows: [] })),
      fetch('/api/legacy/club-stats').then((r) => r.json()).catch(() => ({ rows: [] })),
      fetch('/api/legacy/matches').then((r) => r.json()).catch(() => ({ rows: [] })),
    ])
    if (pRes.migrationRequired || cRes.migrationRequired || mRes.migrationRequired) setMigrationNeeded(true)
    setPlayerRows(pRes.rows || [])
    setClubRows(cRes.rows || [])
    setMatchRows(mRes.rows || [])
  }, [])

  const init = useCallback(async () => {
    const supabase = createClient()
    const { data: { user: authUser } } = await supabase.auth.getUser()
    if (!authUser) { setLoading(false); return }
    const { data: profile } = await supabase.from('user_profiles').select('role, name').eq('user_id', authUser.id).single()
    setUser({ ...authUser, role: profile?.role, name: profile?.name })
    if (!profile || !['admin', 'data_admin', 'coach', 'asst_coach'].includes(profile.role)) { setLoading(false); return }

    const { data: club } = await supabase
      .from('club_settings').select('*')
      .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    setSeasonMonth(club?.season_start_month || null)
    setCurrentSeasonYear(typeof club?.current_season_year === 'number' ? club.current_season_year : null)
    // Default to the most recent PAST season (active/live season minus one).
    const cur = getActiveSeasonYear(club?.current_season_year, club?.season_start_month || null) - 1
    setActiveSeason(cur)
    setPForm(emptyPlayerForm(cur))
    setCForm(emptyClubForm(cur))
    setMForm(emptyMatchForm(cur))

    try {
      const pr = await fetch('/api/admin/players').then((r) => r.json())
      setPlayers((pr.players || []).map((p: any) => ({ user_id: p.user_id, name: p.name, player_number_display: p.player_number_display })))
    } catch {}
    await loadRows()
    setLoading(false)
  }, [loadRows])

  useEffect(() => { init() }, [init])

  // Reconciliation preview: when a real player is linked in the form, show how
  // this legacy entry sits against their live total so the admin can sanity-check.
  useEffect(() => {
    if (!pForm.player_id) { setLinkPreview(null); return }
    let cancelled = false
    fetch(`/api/players/career-stats?playerId=${pForm.player_id}`).then((r) => r.json()).then((d) => {
      if (cancelled || !d || d.error) return
      const legacyCaps = d.legacy?.caps ?? 0
      const careerGames = d.career?.games ?? 0
      setLinkPreview({ liveCaps: Math.max(0, careerGames - legacyCaps), legacyCaps })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [pForm.player_id])

  // Keep the active season in sync with the forms (only when not editing an existing row).
  useEffect(() => {
    setPForm((f) => (f.id ? f : { ...f, season_year: activeSeason }))
    setCForm((f) => (f.id ? f : { ...f, season_year: activeSeason }))
    setMForm((f) => (f.id ? f : { ...f, season_year: activeSeason }))
  }, [activeSeason])

  // Load the completed-TeamMaster-season history (rollover snapshots + real
  // fixtures) for the selected season, so a season played inside TeamMaster
  // shows its actual records here too — not only hand-entered legacy rows.
  useEffect(() => {
    if (!canView) return
    let cancelled = false
    setHistory(null)
    fetch(`/api/legacy/season-history?season=${activeSeason}`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled && d && !d.error) setHistory({ clubSnapshot: d.clubSnapshot || null, playerSnapshots: d.playerSnapshots || [], fixtures: d.fixtures || [] }) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [activeSeason, canView])

  async function savePlayer() {
    if (!pForm.player_name.trim() && !pForm.player_id) { toast('Pick a player or type a name.', 'warning'); return }
    setSavingP(true)
    try {
      const chosen = players.find((p) => p.user_id === pForm.player_id)
      const body = { ...pForm, player_name: chosen?.name || pForm.player_name.trim(), player_id: pForm.player_id || null }
      const res = await fetch('/api/legacy/player-stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!res.ok) { toast(j.error || 'Could not save.', 'error'); return }
      toast(`Saved ${body.player_name}'s ${seasonSpanLabel(seasonMonth, pForm.season_year)} record.`, 'success')
      setPForm(emptyPlayerForm(activeSeason))
      await loadRows()
    } finally { setSavingP(false) }
  }

  async function saveClub() {
    setSavingC(true)
    try {
      const res = await fetch('/api/legacy/club-stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cForm) })
      const j = await res.json()
      if (!res.ok) { toast(j.error || 'Could not save.', 'error'); return }
      toast(`Saved the club's ${seasonSpanLabel(seasonMonth, cForm.season_year)} record.`, 'success')
      setCForm(emptyClubForm(activeSeason))
      await loadRows()
    } finally { setSavingC(false) }
  }

  async function saveMatch() {
    if (!mForm.match_date) { toast('Pick the match date.', 'warning'); return }
    if (!mForm.opponent.trim()) { toast('Enter the opponent.', 'warning'); return }
    setSavingM(true)
    try {
      const post = (allowDuplicate = false) => fetch('/api/legacy/matches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...mForm, opponent: mForm.opponent.trim(), allowDuplicate }),
      })
      let res = await post()
      let j = await res.json()
      // Duplicate fixture — let the admin confirm it's a genuine second match, then force it.
      if (!res.ok && j.code === 'duplicate') {
        if (await confirmUser(`${j.error} Add it anyway?`, { confirmText: 'Add anyway' })) {
          res = await post(true); j = await res.json()
        } else { return }
      }
      if (!res.ok) { toast(j.error || 'Could not save.', 'error'); return }
      toast(`Saved the past fixture vs ${mForm.opponent.trim()}.`, 'success')
      setMForm(emptyMatchForm(activeSeason))
      await loadRows()
    } finally { setSavingM(false) }
  }
  async function deleteMatch(id: string) {
    const res = await fetch(`/api/legacy/matches?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Removed.', 'success'); setMatchRows((r) => r.filter((x) => x.id !== id)) }
    else toast('Could not remove.', 'error')
  }

  async function linkRowToPlayer(rowId: string, playerId: string) {
    const res = await fetch(`/api/legacy/player-stats/${rowId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ player_id: playerId }) })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) { toast(j.error || 'Could not link.', 'error'); return }
    toast('Linked to player — their profile now shows this history.', 'success')
    setLinkingRow(null)
    await loadRows()
  }

  async function deletePlayer(id: string) {
    const res = await fetch(`/api/legacy/player-stats/${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Removed.', 'success'); setPlayerRows((r) => r.filter((x) => x.id !== id)) }
    else toast('Could not remove.', 'error')
  }
  async function deleteClub(id: string) {
    const res = await fetch(`/api/legacy/club-stats?id=${id}`, { method: 'DELETE' })
    if (res.ok) { toast('Removed.', 'success'); setClubRows((r) => r.filter((x) => x.id !== id)) }
    else toast('Could not remove.', 'error')
  }

  function editPlayer(row: PlayerRow) {
    setPForm({ ...emptyPlayerForm(row.season_year), ...row, player_id: row.player_id || '', notes: row.notes || '' } as any)
    setTab('players'); window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  function editClub(row: ClubRow) {
    setCForm({ ...emptyClubForm(row.season_year), ...row, honours: row.honours || '', notes: row.notes || '' } as any)
    setTab('club'); window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (loading) {
    return <Layout pageTitle="Legacy data"><div className="p-8 text-center text-tm-text-3">Loading…</div></Layout>
  }
  if (!canView) {
    return (
      <Layout pageTitle="Legacy data">
        <div className="max-w-xl mx-auto mt-10 bg-tm-surface border border-tm-border rounded-card p-6 text-center">
          <History className="w-8 h-8 text-tm-text-3 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-tm-text-1 mb-1">No access</h2>
          <p className="text-sm text-tm-text-3">Legacy data is available to the data admin, admins and coaches.</p>
        </div>
      </Layout>
    )
  }

  return (
    <Layout pageTitle="Legacy data">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-tm-text-1 flex items-center gap-2"><History className="w-6 h-6 text-tm-secondary" /> Legacy data{!canWrite && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-tm-surface-hover text-tm-text-3 inline-flex items-center gap-1"><Eye className="w-3 h-3" /> View only</span>}</h1>
          <p className="text-sm text-tm-text-3 mt-1">
            {canWrite
              ? "Carry your club's past history into TeamMaster so stats reflect the real totals — not just what's tracked since you started. Enter it per season; it's added on top of live data."
              : isCoach
                ? "Your squad's pre-TeamMaster player history, plus the club's past fixtures and record. Search within each category below. Entry is handled by the data admin."
                : "Your club's pre-TeamMaster history, carried over so stats reflect the real totals. Search within each category below. Entry is handled by the data admin."}
          </p>
        </div>

        {migrationNeeded && canWrite && (
          <div className="flex items-start gap-3 rounded-card border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-tm-text-1">
            <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
            <div>Legacy tables aren&apos;t set up yet. Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/070_legacy_data.sql</code> in the Supabase SQL editor, then reload. You can fill the forms, but saving won&apos;t work until then.</div>
          </div>
        )}

        {/* Season + tabs */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-tm-text-3 uppercase">Season</span>
            <select value={activeSeason} onChange={(e) => setActiveSeason(parseInt(e.target.value, 10))} className={inputCls + ' w-auto'}>
              {seasonYears.map((y) => <option key={y} value={y}>{seasonSpanLabel(seasonMonth, y)}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1 rounded-[8px] bg-tm-surface-hover p-1">
            <button onClick={() => setTab('players')} className={`px-3 py-1.5 rounded-[6px] text-sm font-medium inline-flex items-center gap-1.5 ${tab === 'players' ? 'bg-tm-secondary text-tm-on-secondary' : 'text-tm-text-2'}`}><Users className="w-4 h-4" /> Player stats</button>
            <button onClick={() => setTab('club')} className={`px-3 py-1.5 rounded-[6px] text-sm font-medium inline-flex items-center gap-1.5 ${tab === 'club' ? 'bg-tm-secondary text-tm-on-secondary' : 'text-tm-text-2'}`}><Trophy className="w-4 h-4" /> Club record</button>
            <button onClick={() => setTab('fixtures')} className={`px-3 py-1.5 rounded-[6px] text-sm font-medium inline-flex items-center gap-1.5 ${tab === 'fixtures' ? 'bg-tm-secondary text-tm-on-secondary' : 'text-tm-text-2'}`}><CalendarDays className="w-4 h-4" /> Past fixtures</button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-tm-text-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tab === 'players' ? 'Search players…' : tab === 'fixtures' ? 'Search opponents…' : 'Search seasons / honours…'}
                className={inputCls + ' w-48 pl-8'}
              />
            </div>
            {canWrite && (
              <button onClick={() => setShowScan(true)} className="inline-flex items-center gap-1.5 rounded-[6px] border border-tm-secondary/40 text-tm-secondary px-3 py-1.5 text-sm font-medium hover:bg-tm-secondary/10"><ScanLine className="w-4 h-4" /> Scan a document (AI)</button>
            )}
          </div>
        </div>

        {/* Completed-TeamMaster-season records (rollover snapshots + real
            fixtures) for the selected season — read-only, distinct from the
            hand-entered legacy rows below. */}
        <CompletedSeasonPanel tab={tab} history={history} label={seasonSpanLabel(seasonMonth, activeSeason)} seasonMonth={seasonMonth} />

        {tab === 'players' ? (
          <>
            {/* Player form — data admin only */}
            {canWrite && (
            <div className="bg-tm-surface border border-tm-border rounded-card p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-tm-text-1">{pForm.id ? 'Edit' : 'Add'} a player&apos;s season record</h2>
                {pForm.id && <button onClick={() => setPForm(emptyPlayerForm(activeSeason))} className="text-xs text-tm-text-3 inline-flex items-center gap-1"><X className="w-3 h-3" /> Cancel edit</button>}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                <div>
                  <label className={labelCls}>Player</label>
                  <select value={pForm.player_id} onChange={(e) => setPForm({ ...pForm, player_id: e.target.value })} className={inputCls}>
                    <option value="">— Link to a player —</option>
                    {players.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}{p.player_number_display ? ` · ${p.player_number_display}` : ''}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>…or name (not yet on TeamMaster)</label>
                  <input value={pForm.player_name} onChange={(e) => setPForm({ ...pForm, player_name: e.target.value })} placeholder="e.g. John Okello (retired)" className={inputCls} disabled={!!pForm.player_id} />
                </div>
                <div>
                  <label className={labelCls}>Season</label>
                  <select value={pForm.season_year} onChange={(e) => setPForm({ ...pForm, season_year: parseInt(e.target.value, 10) })} className={inputCls}>
                    {seasonYears.map((y) => <option key={y} value={y}>{seasonSpanLabel(seasonMonth, y)}</option>)}
                  </select>
                </div>
              </div>
              {linkPreview && (
                <div className="mb-4 text-xs rounded-[6px] bg-tm-secondary/5 border border-tm-secondary/20 px-3 py-2 text-tm-text-2">
                  This player currently shows <strong className="text-tm-text-1">{linkPreview.liveCaps + linkPreview.legacyCaps}</strong> career caps ({linkPreview.liveCaps} live + {linkPreview.legacyCaps} legacy). The caps you enter here are added to their legacy history for this season and shown on their profile — legacy never counts toward the live season.
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 mb-4">
                {PLAYER_METRICS.map((m) => (
                  <div key={m.key as string}>
                    <label className={labelCls}>{m.label}</label>
                    <input type="number" min={0} value={(pForm as any)[m.key]} onChange={(e) => setPForm({ ...pForm, [m.key]: Math.max(0, parseInt(e.target.value || '0', 10)) })} className={inputCls} />
                  </div>
                ))}
              </div>
              <div className="mb-4">
                <label className={labelCls}>Notes (optional)</label>
                <input value={pForm.notes} onChange={(e) => setPForm({ ...pForm, notes: e.target.value })} placeholder="Source, caveats…" className={inputCls} />
              </div>
              <Button onClick={savePlayer} disabled={savingP} icon={Save}>{savingP ? 'Saving…' : pForm.id ? 'Update record' : 'Save record'}</Button>
            </div>
            )}

            {/* Player list */}
            <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
              <div className="px-5 py-3 border-b border-tm-border flex items-center justify-between">
                <span className="text-sm font-semibold text-tm-text-1">{canWrite ? 'Entered player records' : isCoach ? "Your squad's player history" : 'Player history'} ({playerRowsF.length}{sq ? ` of ${playerRows.length}` : ''})</span>
                {canWrite && <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 text-sm text-tm-text-2 hover:text-tm-secondary"><Upload className="w-4 h-4" /> Import CSV</button>}
              </div>
              {playerRowsF.length === 0 ? (
                <div className="p-8 text-center text-tm-text-3 text-sm flex flex-col items-center gap-2"><Archive className="w-6 h-6" /> {sq ? 'No matching records.' : isCoach ? 'No legacy records for your squad yet.' : 'No legacy player records yet.'}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-tm-text-3 uppercase border-b border-tm-border">
                      <th className="px-4 py-2">Player</th><th className="px-4 py-2">Season</th><th className="px-4 py-2">Caps</th><th className="px-4 py-2">Tries</th><th className="px-4 py-2">Tackles</th><th className="px-4 py-2">Att.</th>{canWrite && <th className="px-4 py-2"></th>}
                    </tr></thead>
                    <tbody>
                      {playerRowsF.map((r) => (
                        <tr key={r.id} className="border-b border-tm-border/50 hover:bg-tm-surface-hover">
                          <td className="px-4 py-2 text-tm-text-1 font-medium">{r.player_name}{!r.player_id && canWrite && <span className="ml-1.5 text-[10px] text-tm-text-3">(unlinked)</span>}</td>
                          <td className="px-4 py-2 text-tm-text-2">{seasonSpanLabel(seasonMonth, r.season_year)}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.caps}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.tries}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.tackles_made}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.training_sessions ? `${r.training_present}/${r.training_sessions}` : '—'}</td>
                          {canWrite && (
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {!r.player_id && <button onClick={() => setLinkingRow(r)} className="text-xs text-tm-secondary hover:underline px-1 inline-flex items-center gap-1"><LinkIcon className="w-3.5 h-3.5" /> Link</button>}
                            <button onClick={() => editPlayer(r)} className="text-tm-text-3 hover:text-tm-secondary p-1"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => deletePlayer(r.id)} className="text-tm-text-3 hover:text-[#E05757] p-1"><Trash2 className="w-4 h-4" /></button>
                          </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : tab === 'club' ? (
          <>
            {/* Club form — data admin only */}
            {canWrite && (
            <div className="bg-tm-surface border border-tm-border rounded-card p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-tm-text-1">{cForm.id ? 'Edit' : 'Add'} the club&apos;s season record</h2>
                {cForm.id && <button onClick={() => setCForm(emptyClubForm(activeSeason))} className="text-xs text-tm-text-3 inline-flex items-center gap-1"><X className="w-3 h-3" /> Cancel edit</button>}
              </div>
              <div className="mb-4 max-w-xs">
                <label className={labelCls}>Season</label>
                <select value={cForm.season_year} onChange={(e) => setCForm({ ...cForm, season_year: parseInt(e.target.value, 10) })} className={inputCls}>
                  {seasonYears.map((y) => <option key={y} value={y}>{seasonSpanLabel(seasonMonth, y)}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                {CLUB_METRICS.map((m) => (
                  <div key={m.key as string}>
                    <label className={labelCls}>{m.label}</label>
                    <input type="number" min={0} value={(cForm as any)[m.key]} onChange={(e) => setCForm({ ...cForm, [m.key]: Math.max(0, parseInt(e.target.value || '0', 10)) })} className={inputCls} />
                  </div>
                ))}
              </div>
              <div className="mb-4">
                <label className={labelCls}>Honours / trophies (optional)</label>
                <input value={cForm.honours} onChange={(e) => setCForm({ ...cForm, honours: e.target.value })} placeholder="e.g. League champions, Cup runners-up" className={inputCls} />
              </div>
              <Button onClick={saveClub} disabled={savingC} icon={Save}>{savingC ? 'Saving…' : cForm.id ? 'Update record' : 'Save record'}</Button>
            </div>
            )}

            {/* Club list */}
            <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
              <div className="px-5 py-3 border-b border-tm-border flex items-center justify-between">
                <span className="text-sm font-semibold text-tm-text-1">{canWrite ? 'Entered club records' : 'Club record history'} ({clubRowsF.length}{sq ? ` of ${clubRows.length}` : ''})</span>
                {canWrite && <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 text-sm text-tm-text-2 hover:text-tm-secondary"><Upload className="w-4 h-4" /> Import CSV</button>}
              </div>
              {clubRowsF.length === 0 ? (
                <div className="p-8 text-center text-tm-text-3 text-sm flex flex-col items-center gap-2"><Archive className="w-6 h-6" /> {sq ? 'No matching records.' : 'No legacy club records yet.'}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-tm-text-3 uppercase border-b border-tm-border">
                      <th className="px-4 py-2">Season</th><th className="px-4 py-2">P</th><th className="px-4 py-2">W</th><th className="px-4 py-2">D</th><th className="px-4 py-2">L</th><th className="px-4 py-2">Honours</th>{canWrite && <th className="px-4 py-2"></th>}
                    </tr></thead>
                    <tbody>
                      {clubRowsF.map((r) => (
                        <tr key={r.id} className="border-b border-tm-border/50 hover:bg-tm-surface-hover">
                          <td className="px-4 py-2 text-tm-text-1 font-medium">{seasonSpanLabel(seasonMonth, r.season_year)}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.played}</td>
                          <td className="px-4 py-2 text-success">{r.won}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.drawn}</td>
                          <td className="px-4 py-2 text-[#E05757]">{r.lost}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.honours || '—'}</td>
                          {canWrite && (
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            <button onClick={() => editClub(r)} className="text-tm-text-3 hover:text-tm-secondary p-1"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => deleteClub(r.id)} className="text-tm-text-3 hover:text-[#E05757] p-1"><Trash2 className="w-4 h-4" /></button>
                          </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Past fixtures (detailed Model B) — real match rows flagged legacy,
                so they flow into the club's all-time record and fixtures history. */}
            {canWrite && (
            <div className="flex items-start gap-3 rounded-card border border-tm-secondary/25 bg-tm-secondary/5 px-4 py-3 text-sm text-tm-text-2">
              <CalendarDays className="w-5 h-5 text-tm-secondary flex-shrink-0 mt-0.5" />
              <div>Add individual past matches with their results. These become real fixtures tagged as history, so they count toward the club&apos;s all-time record and show in the fixtures list. <strong className="text-tm-text-1">Use this instead of the Club record baseline for a season — not both</strong>, or that season would be counted twice.</div>
            </div>
            )}

            {/* Fixture form — data admin only */}
            {canWrite && (
            <div className="bg-tm-surface border border-tm-border rounded-card p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-tm-text-1">Add a past fixture</h2>
                {mForm.id === '' ? null : <button onClick={() => setMForm(emptyMatchForm(activeSeason))} className="text-xs text-tm-text-3 inline-flex items-center gap-1"><X className="w-3 h-3" /> Cancel</button>}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                <div>
                  <label className={labelCls}>Match date</label>
                  <input type="date" value={mForm.match_date} onChange={(e) => setMForm({ ...mForm, match_date: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Opponent</label>
                  <input value={mForm.opponent} onChange={(e) => setMForm({ ...mForm, opponent: e.target.value })} placeholder="e.g. Kobs RFC" className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Competition</label>
                  <select value={mForm.tournament_type} onChange={(e) => setMForm({ ...mForm, tournament_type: e.target.value })} className={inputCls}>
                    {TOURNAMENT_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 mb-4">
                <div>
                  <label className={labelCls}>Result</label>
                  <select value={mForm.result} onChange={(e) => setMForm({ ...mForm, result: e.target.value })} className={inputCls}>
                    {RESULT_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Our score</label>
                  <input type="number" min={0} value={mForm.score_our_team} onChange={(e) => setMForm({ ...mForm, score_our_team: Math.max(0, parseInt(e.target.value || '0', 10)) })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Their score</label>
                  <input type="number" min={0} value={mForm.score_opponent} onChange={(e) => setMForm({ ...mForm, score_opponent: Math.max(0, parseInt(e.target.value || '0', 10)) })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Venue (optional)</label>
                  <input value={mForm.venue} onChange={(e) => setMForm({ ...mForm, venue: e.target.value })} placeholder="Home / away / ground" className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Season</label>
                  <select value={mForm.season_year} onChange={(e) => setMForm({ ...mForm, season_year: parseInt(e.target.value, 10) })} className={inputCls}>
                    {seasonYears.map((y) => <option key={y} value={y}>{seasonSpanLabel(seasonMonth, y)}</option>)}
                  </select>
                </div>
              </div>
              <Button onClick={saveMatch} disabled={savingM} icon={Save}>{savingM ? 'Saving…' : 'Save fixture'}</Button>
            </div>
            )}

            {/* Fixture list */}
            <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
              <div className="px-5 py-3 border-b border-tm-border flex items-center justify-between">
                <span className="text-sm font-semibold text-tm-text-1">Past fixtures ({matchRowsF.length}{sq ? ` of ${matchRows.length}` : ''})</span>
                {canWrite && <button onClick={() => setShowImport(true)} className="inline-flex items-center gap-1.5 text-sm text-tm-text-2 hover:text-tm-secondary"><Upload className="w-4 h-4" /> Import CSV</button>}
              </div>
              {matchRowsF.length === 0 ? (
                <div className="p-8 text-center text-tm-text-3 text-sm flex flex-col items-center gap-2"><Archive className="w-6 h-6" /> {sq ? 'No matching fixtures.' : 'No past fixtures entered yet.'}</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-tm-text-3 uppercase border-b border-tm-border">
                      <th className="px-4 py-2">Date</th><th className="px-4 py-2">Opponent</th><th className="px-4 py-2">Comp.</th><th className="px-4 py-2">Result</th><th className="px-4 py-2">Score</th><th className="px-4 py-2">Season</th>{canWrite && <th className="px-4 py-2"></th>}
                    </tr></thead>
                    <tbody>
                      {matchRowsF.map((r) => (
                        <tr key={r.id} className="border-b border-tm-border/50 hover:bg-tm-surface-hover">
                          <td className="px-4 py-2 text-tm-text-2 whitespace-nowrap">{r.match_date}</td>
                          <td className="px-4 py-2 text-tm-text-1 font-medium">{r.opponent}</td>
                          <td className="px-4 py-2 text-tm-text-2 capitalize">{(r.tournament_type || '').replace('_', ' ')}</td>
                          <td className={`px-4 py-2 font-medium ${r.result === 'win' ? 'text-success' : r.result === 'loss' ? 'text-[#E05757]' : 'text-tm-text-2'}`}>{r.result ? r.result.charAt(0).toUpperCase() + r.result.slice(1) : '—'}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.score_our_team}–{r.score_opponent}</td>
                          <td className="px-4 py-2 text-tm-text-2">{r.season_year ? seasonSpanLabel(seasonMonth, r.season_year) : '—'}</td>
                          {canWrite && (
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            <button onClick={() => deleteMatch(r.id)} className="text-tm-text-3 hover:text-[#E05757] p-1"><Trash2 className="w-4 h-4" /></button>
                          </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {showImport && (
        <LegacyImportModal
          category={tab}
          season={activeSeason}
          seasonYears={seasonYears}
          seasonMonth={seasonMonth}
          players={players}
          onClose={() => setShowImport(false)}
          onImported={loadRows}
        />
      )}

      {linkingRow && (
        <LinkPlayerModal
          row={linkingRow}
          players={players}
          seasonLabel={seasonSpanLabel(seasonMonth, linkingRow.season_year)}
          onClose={() => setLinkingRow(null)}
          onLink={(playerId) => linkRowToPlayer(linkingRow.id, playerId)}
        />
      )}

      {showScan && (
        <LegacyScanModal
          season={activeSeason}
          seasonLabel={seasonSpanLabel(seasonMonth, activeSeason)}
          players={players}
          onClose={() => setShowScan(false)}
          onApplied={loadRows}
        />
      )}
    </Layout>
  )
}

// Small picker to attach a name-only legacy row to a real player.
function LinkPlayerModal({ row, players, seasonLabel, onClose, onLink }: {
  row: PlayerRow; players: PlayerOption[]; seasonLabel: string
  onClose: () => void; onLink: (playerId: string) => void
}) {
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState('')
  const filtered = players.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 40)
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-card bg-tm-surface border border-tm-border shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-tm-border">
          <h2 className="font-semibold text-tm-text-1 flex items-center gap-2"><LinkIcon className="w-5 h-5 text-tm-secondary" /> Link to a player</h2>
          <button onClick={onClose} className="text-tm-text-3 hover:text-tm-text-1"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-tm-text-3">Attach <strong className="text-tm-text-1">{row.player_name}</strong>&apos;s {seasonLabel} legacy record to an existing player so it shows on their profile.</p>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players…" className={inputCls} />
          <div className="max-h-56 overflow-y-auto rounded-[6px] border border-tm-border divide-y divide-tm-border/50">
            {filtered.length === 0 ? (
              <div className="p-4 text-center text-sm text-tm-text-3">No matching players.</div>
            ) : filtered.map((p) => (
              <button key={p.user_id} onClick={() => setSelected(p.user_id)} className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between ${selected === p.user_id ? 'bg-tm-secondary/15 text-tm-text-1' : 'text-tm-text-2 hover:bg-tm-surface-hover'}`}>
                <span>{p.name}</span>
                {p.player_number_display && <span className="text-xs text-tm-text-3">{p.player_number_display}</span>}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={onClose} className="px-4 py-2 text-sm text-tm-text-2 border border-tm-border rounded-[6px]">Cancel</button>
            <button disabled={!selected} onClick={() => onLink(selected)} className="px-4 py-2 text-sm font-medium rounded-[6px] bg-tm-secondary text-tm-on-secondary disabled:opacity-50">Link</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// Read-only panel showing a season the club actually PLAYED in TeamMaster:
// rollover snapshots (club record + per-player totals) and the real fixtures.
// Distinct from the hand-entered legacy rows. Renders only when that season has
// data for the active tab, so empty past seasons stay uncluttered.
function CompletedSeasonPanel({ tab, history, label, seasonMonth }: { tab: Tab; history: { clubSnapshot: any; playerSnapshots: any[]; fixtures: any[] } | null; label: string; seasonMonth: string | null }) {
  if (!history) return null
  const hasForTab =
    (tab === 'players' && history.playerSnapshots.length > 0) ||
    (tab === 'club' && !!history.clubSnapshot) ||
    (tab === 'fixtures' && history.fixtures.length > 0)
  if (!hasForTab) return null

  const resultTone = (r: string | null) => r === 'win' || r === 'W' ? 'text-green-400' : r === 'loss' || r === 'L' ? 'text-red-400' : 'text-tm-text-3'
  const resultText = (r: string | null) => r === 'win' ? 'W' : r === 'loss' ? 'L' : r === 'draw' ? 'D' : (r || '–')
  const thCls = 'text-left text-xs font-semibold text-tm-text-3 uppercase px-3 py-2'
  const tdCls = 'px-3 py-2 text-sm text-tm-text-2'

  return (
    <div className="rounded-[10px] border border-tm-secondary/30 bg-tm-secondary/5 overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-tm-secondary/20">
        <Archive className="w-4 h-4 text-tm-secondary" />
        <span className="text-sm font-semibold text-tm-text-1">Completed {label} season</span>
        <span className="text-xs text-tm-text-3">· recorded in TeamMaster</span>
      </div>

      {tab === 'club' && history.clubSnapshot && (() => {
        const c = history.clubSnapshot
        const cells: [string, any][] = [['Played', c.played], ['Won', c.won], ['Drawn', c.drawn], ['Lost', c.lost], ['Points for', c.points_for], ['Points against', c.points_against], ['Tries', c.tries_for], ['Players', c.player_count]]
        return (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-tm-border/40">
            {cells.map(([k, v]) => (
              <div key={k} className="bg-tm-surface px-3 py-2.5">
                <div className="text-xs text-tm-text-3 uppercase">{k}</div>
                <div className="text-lg font-semibold text-tm-text-1">{v ?? 0}</div>
              </div>
            ))}
          </div>
        )
      })()}

      {tab === 'players' && history.playerSnapshots.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="bg-tm-surface-hover/50">
              <tr><th className={thCls}>Player</th><th className={thCls}>Squad</th><th className={thCls}>Games</th><th className={thCls}>Tries</th><th className={thCls}>Tackles</th><th className={thCls}>Attendance</th></tr>
            </thead>
            <tbody className="divide-y divide-tm-border/40">
              {history.playerSnapshots.map((p) => (
                <tr key={p.id}>
                  <td className={tdCls + ' font-medium text-tm-text-1'}>{p.player_name}</td>
                  <td className={tdCls}>{p.squad_age_group || '–'}{p.squad_gender ? ` ${p.squad_gender}` : ''}</td>
                  <td className={tdCls}>{p.games ?? 0}</td>
                  <td className={tdCls}>{p.tries ?? 0}</td>
                  <td className={tdCls}>{p.tackles ?? 0}</td>
                  <td className={tdCls}>{(p.present ?? 0)}/{(p.sessions ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'fixtures' && history.fixtures.length > 0 && (
        <div className="divide-y divide-tm-border/40">
          {history.fixtures.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className={`text-sm font-bold w-5 ${resultTone(m.result)}`}>{resultText(m.result)}</span>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-tm-text-1 truncate">vs {m.opponent}</div>
                <div className="text-xs text-tm-text-3">{m.match_date ? new Date(m.match_date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''}{m.tournament_type ? ` · ${String(m.tournament_type).replace('_', ' ')}` : ''}{m.venue ? ` · ${m.venue}` : ''}</div>
              </div>
              {(m.score_our_team != null || m.score_opponent != null) && (
                <span className="text-sm font-semibold text-tm-text-2 tabular-nums">{m.score_our_team ?? 0}–{m.score_opponent ?? 0}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
