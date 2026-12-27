'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui'
import { toast } from '@/lib/toast'
import { CalendarClock, ArrowRight, Trophy, Users, ArrowUpRight, UserMinus, AlertTriangle, CheckCircle2, History } from 'lucide-react'

interface ProposedMove { playerId: string; name: string; fromAgeGroup: string | null; toAgeGroup: string; gender: string | null; isGraduate: boolean }
interface Leaver { playerId: string; name: string; status: string }
interface Preview {
  currentSeason: number; currentLabel: string; nextSeason: number; nextLabel: string
  seasonSet: boolean; snapshotCount: number; proposedMoves: ProposedMove[]; leavers: Leaver[]
  migrationNeeded?: boolean
}
interface ClubSnap {
  season_year: number; played: number; won: number; drawn: number; lost: number
  points_for: number; points_against: number; tries_for: number; player_count: number
}

export default function SeasonPage() {
  const [loading, setLoading] = useState(true)
  const [canView, setCanView] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [seasons, setSeasons] = useState<ClubSnap[]>([])
  const [moveSel, setMoveSel] = useState<Record<string, boolean>>({})
  const [archiveSel, setArchiveSel] = useState<Record<string, boolean>>({})
  const [confirming, setConfirming] = useState(false)
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState<{ nextLabel: string; snapshotted: number; advanced: number; archived: number } | null>(null)

  const loadPreview = useCallback(async () => {
    const [pRes, sRes] = await Promise.all([
      fetch('/api/season/rollover').then((r) => r.json()).catch(() => null),
      fetch('/api/season/snapshots').then((r) => r.json()).catch(() => ({ seasons: [] })),
    ])
    if (pRes) {
      setPreview(pRes)
      // default: select every proposed move; leavers unticked (opt-in archive)
      const ms: Record<string, boolean> = {}
      for (const m of pRes.proposedMoves || []) ms[m.playerId] = true
      setMoveSel(ms)
    }
    if (sRes?.migrationNeeded) setMigrationNeeded(true)
    setSeasons(sRes?.seasons || [])
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { if (!cancelled) { setCanView(false); setLoading(false) } return }
      const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', user.id).single()
      const ok = profile?.role === 'admin'
      if (cancelled) return
      setCanView(ok)
      if (ok) await loadPreview()
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [loadPreview])

  async function runRollover() {
    if (!preview) return
    setRunning(true)
    try {
      const confirmMoveIds = Object.keys(moveSel).filter((id) => moveSel[id])
      const archiveIds = Object.keys(archiveSel).filter((id) => archiveSel[id])
      const res = await fetch('/api/season/rollover', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmMoveIds, archiveIds }),
      })
      const j = await res.json()
      if (!res.ok) {
        if (j.migrationNeeded) { setMigrationNeeded(true); toast('Run migration 075 first.', 'warning') }
        else toast(j.error || 'Rollover failed.', 'error')
        return
      }
      setDone({ nextLabel: j.nextLabel, snapshotted: j.snapshotted, advanced: j.advanced, archived: j.archived })
      setConfirming(false)
      toast(`Season rolled over to ${j.nextLabel}.`, 'success')
      await loadPreview()
    } catch {
      toast('Rollover failed.', 'error')
    } finally {
      setRunning(false)
    }
  }

  if (loading) return <Layout pageTitle="Season"><div className="p-8 text-center text-tm-text-3">Loading…</div></Layout>
  if (!canView) {
    return (
      <Layout pageTitle="Season">
        <div className="max-w-xl mx-auto mt-10 bg-tm-surface border border-tm-border rounded-card p-6 text-center">
          <CalendarClock className="w-8 h-8 text-tm-text-3 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-tm-text-1 mb-1">No access</h2>
          <p className="text-sm text-tm-text-3">Season management is available to the club admin.</p>
        </div>
      </Layout>
    )
  }

  const moves = preview?.proposedMoves || []
  const leavers = preview?.leavers || []

  return (
    <Layout pageTitle="Season">
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-bold text-tm-text-1">Season management</h1>
          <p className="text-sm text-tm-text-3 mt-1">Start a new season: snapshot the finished one, advance players who&apos;ve aged up, review leavers, and notify the club.</p>
        </div>

        {migrationNeeded && (
          <div className="bg-warning/10 border border-warning/30 text-warning rounded-card px-4 py-3 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>Run <code className="px-1 rounded bg-tm-surface-hover">supabase/migrations/075_season_rollover.sql</code> in Supabase, then reload. You can preview below, but rolling over won&apos;t work until then.</span>
          </div>
        )}

        {/* Current season card */}
        <div className="bg-tm-surface border border-tm-border rounded-card p-5">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="text-xs text-tm-text-3 uppercase tracking-wide">Current season</div>
              <div className="flex items-center gap-3 mt-1">
                <span className="text-2xl font-bold text-tm-text-1">{preview?.currentLabel}</span>
                <ArrowRight className="w-5 h-5 text-tm-text-3" />
                <span className="text-2xl font-bold text-tm-secondary">{preview?.nextLabel}</span>
              </div>
              {!preview?.seasonSet && <div className="text-xs text-tm-text-3 mt-1">Currently derived from the calendar — rolling over sets it explicitly.</div>}
            </div>
            <Button icon={CalendarClock} onClick={() => setConfirming(true)}>Start new season…</Button>
          </div>
        </div>

        {done && (
          <div className="bg-success/10 border border-success/30 rounded-card px-4 py-3 text-sm text-success flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" /> Rolled over to {done.nextLabel}: {done.snapshotted} players snapshotted · {done.advanced} advanced · {done.archived} archived.
          </div>
        )}

        {/* Review: proposed squad moves */}
        <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
          <div className="px-5 py-3 border-b border-tm-border flex items-center gap-2">
            <ArrowUpRight className="w-4 h-4 text-tm-secondary" />
            <span className="text-sm font-semibold text-tm-text-1">Squad advancements for {preview?.nextLabel} ({moves.length})</span>
          </div>
          {moves.length === 0 ? (
            <div className="p-6 text-center text-tm-text-3 text-sm">No players change age group next season.</div>
          ) : (
            <div className="divide-y divide-tm-border/50">
              {moves.map((m) => (
                <label key={m.playerId} className="flex items-center gap-3 px-5 py-2.5 cursor-pointer hover:bg-tm-surface-hover">
                  <input type="checkbox" checked={!!moveSel[m.playerId]} onChange={(e) => setMoveSel((s) => ({ ...s, [m.playerId]: e.target.checked }))} />
                  <span className="text-sm text-tm-text-1 flex-1">{m.name}{m.isGraduate && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-tm-secondary/15 text-tm-secondary">graduate</span>}</span>
                  <span className="text-xs text-tm-text-2">{m.fromAgeGroup || '—'} <ArrowRight className="w-3 h-3 inline" /> {m.toAgeGroup}{m.gender ? ` ${m.gender}` : ''}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Review: leavers */}
        <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
          <div className="px-5 py-3 border-b border-tm-border flex items-center gap-2">
            <UserMinus className="w-4 h-4 text-tm-text-2" />
            <span className="text-sm font-semibold text-tm-text-1">Leavers to review ({leavers.length})</span>
          </div>
          {leavers.length === 0 ? (
            <div className="p-6 text-center text-tm-text-3 text-sm">No inactive, suspended or released players to review.</div>
          ) : (
            <>
              <div className="px-5 py-2 text-xs text-tm-text-3">Tick to archive (sets the player inactive). Leave unticked to keep them on the roster.</div>
              <div className="divide-y divide-tm-border/50">
                {leavers.map((l) => (
                  <label key={l.playerId} className="flex items-center gap-3 px-5 py-2.5 cursor-pointer hover:bg-tm-surface-hover">
                    <input type="checkbox" checked={!!archiveSel[l.playerId]} onChange={(e) => setArchiveSel((s) => ({ ...s, [l.playerId]: e.target.checked }))} />
                    <span className="text-sm text-tm-text-1 flex-1">{l.name}</span>
                    <span className="text-xs text-tm-text-3 capitalize">{l.status}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Past seasons */}
        <div className="bg-tm-surface border border-tm-border rounded-card overflow-hidden">
          <div className="px-5 py-3 border-b border-tm-border flex items-center gap-2">
            <History className="w-4 h-4 text-tm-text-2" />
            <span className="text-sm font-semibold text-tm-text-1">Past seasons ({seasons.length})</span>
          </div>
          {seasons.length === 0 ? (
            <div className="p-6 text-center text-tm-text-3 text-sm">No seasons archived yet. Snapshots appear here after your first rollover.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-tm-text-3 uppercase border-b border-tm-border">
                  <th className="px-5 py-2">Season</th><th className="px-3 py-2">P</th><th className="px-3 py-2">W</th><th className="px-3 py-2">D</th><th className="px-3 py-2">L</th><th className="px-3 py-2">PF</th><th className="px-3 py-2">PA</th><th className="px-3 py-2">Tries</th><th className="px-3 py-2">Players</th>
                </tr></thead>
                <tbody>
                  {seasons.map((s) => (
                    <tr key={s.season_year} className="border-t border-tm-border/50">
                      <td className="px-5 py-1.5 text-tm-text-1">{s.season_year}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.played}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.won}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.drawn}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.lost}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.points_for}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.points_against}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.tries_for}</td>
                      <td className="px-3 py-1.5 text-tm-text-2">{s.player_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Confirm dialog */}
      {confirming && preview && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={() => !running && setConfirming(false)}>
          <div className="w-full max-w-md rounded-card bg-tm-surface border border-tm-border shadow-xl p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold text-tm-text-1 flex items-center gap-2"><CalendarClock className="w-5 h-5 text-tm-secondary" /> Start {preview.nextLabel}?</h2>
            <ul className="mt-3 space-y-2 text-sm text-tm-text-2">
              <li className="flex items-center gap-2"><Trophy className="w-4 h-4 text-tm-text-3" /> Snapshot {preview.currentLabel} ({preview.snapshotCount} players + club record)</li>
              <li className="flex items-center gap-2"><ArrowUpRight className="w-4 h-4 text-tm-text-3" /> Advance {Object.values(moveSel).filter(Boolean).length} player(s) to their new squad</li>
              <li className="flex items-center gap-2"><UserMinus className="w-4 h-4 text-tm-text-3" /> Archive {Object.values(archiveSel).filter(Boolean).length} leaver(s)</li>
              <li className="flex items-center gap-2"><Users className="w-4 h-4 text-tm-text-3" /> Notify the squad the new season has started</li>
            </ul>
            <p className="text-xs text-tm-text-3 mt-3">Career totals are kept. Last season&apos;s figures stay viewable under Past seasons.</p>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button onClick={() => setConfirming(false)} disabled={running} className="px-4 py-2 text-sm rounded-[6px] border border-tm-border text-tm-text-2 hover:bg-tm-surface-hover disabled:opacity-50">Cancel</button>
              <Button onClick={runRollover} disabled={running}>{running ? 'Rolling over…' : `Start ${preview.nextLabel}`}</Button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
