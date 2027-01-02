'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import { Activity, Search, X, TrendingUp, AlertTriangle } from 'lucide-react'
import FitnessTests from '@/components/FitnessTests'

interface RosterPlayer {
  user_id: string
  name: string
  profile_picture_url: string | null
  status: string
  squad: string | null
  latest_fitness: { score: number; test_date: string; weeks_old: number; decayed: number } | null
}

// Colour a fitness score 0-100 by band (red → amber → green), icon-independent.
function scoreTone(score: number): string {
  if (score >= 75) return 'bg-success/15 text-success'
  if (score >= 55) return 'bg-warning/15 text-warning'
  return 'bg-[#E05757]/15 text-[#E05757]'
}

function freshness(weeks: number): { label: string; stale: boolean } {
  if (weeks <= 6) return { label: 'current', stale: false }
  if (weeks < 16) return { label: `${Math.round(weeks)}w old`, stale: false }
  return { label: 'stale — retest', stale: true }
}

export default function FitnessPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationNeeded, setMigrationNeeded] = useState(false)
  const [players, setPlayers] = useState<RosterPlayer[]>([])
  const [scoped, setScoped] = useState(false)
  const [q, setQ] = useState('')
  const [recordFor, setRecordFor] = useState<RosterPlayer | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/fitness/roster', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      if (data.migrationRequired) { setMigrationNeeded(true); return }
      setPlayers(data.players || [])
      setScoped(!!data.scoped)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = players.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
  const tested = players.filter((p) => p.latest_fitness).length
  const avg = tested > 0
    ? Math.round(players.filter((p) => p.latest_fitness).reduce((s, p) => s + (p.latest_fitness!.score), 0) / tested)
    : null

  if (denied) {
    return (
      <Layout pageTitle="Fitness">
        <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center">
          <Activity className="mx-auto mb-3 h-8 w-8 text-tm-text-3" />
          <p className="text-tm-text-1 font-semibold">No access</p>
          <p className="mt-1 text-sm text-tm-text-3">The Fitness feature is for the S&amp;C coach, physio and admins.</p>
        </div>
      </Layout>
    )
  }

  return (
    <Layout pageTitle="Fitness">
      <div className="space-y-5">
        {/* Header / intro */}
        <div className="rounded-xl border border-tm-border bg-tm-surface p-5">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-tm-secondary/15 p-2.5"><Activity className="h-5 w-5 text-tm-secondary" /></div>
            <div>
              <h2 className="text-lg font-bold text-tm-text-1">Fitness tracking</h2>
              <p className="mt-0.5 text-sm text-tm-text-3">
                Record and track each player&apos;s fitness-test score (0&ndash;100). The latest score feeds the
                player rating engine and decays over time, so retest regularly to keep it accurate.
                {scoped ? ' Showing the players in your assigned squad(s).' : ' Showing all players.'}
              </p>
            </div>
          </div>
          {/* Summary tiles */}
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-tm-border bg-tm-bg p-3">
              <p className="text-xs text-tm-text-3">Players</p>
              <p className="text-xl font-bold text-tm-text-1">{players.length}</p>
            </div>
            <div className="rounded-lg border border-tm-border bg-tm-bg p-3">
              <p className="text-xs text-tm-text-3">With a test</p>
              <p className="text-xl font-bold text-tm-text-1">{tested}<span className="text-sm font-normal text-tm-text-3">/{players.length}</span></p>
            </div>
            <div className="rounded-lg border border-tm-border bg-tm-bg p-3">
              <p className="text-xs text-tm-text-3">Avg score</p>
              <p className="text-xl font-bold text-tm-text-1">{avg ?? '—'}</p>
            </div>
          </div>
        </div>

        {migrationNeeded && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" />
            <span>Run migration <code>080_fitness_tests.sql</code> to enable fitness tracking.</span>
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tm-text-3" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search players…"
            className="w-full rounded-lg border border-tm-border bg-tm-surface py-2 pl-9 pr-3 text-sm text-tm-text-1 placeholder:text-tm-text-3 focus:border-tm-primary focus:outline-none"
          />
        </div>

        {/* Roster */}
        {loading ? (
          <p className="py-8 text-center text-sm text-tm-text-3">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="py-8 text-center text-sm text-tm-text-3">No players to show.</p>
        ) : (
          <div className="grid gap-2">
            {filtered.map((p) => {
              const lf = p.latest_fitness
              const fr = lf ? freshness(lf.weeks_old) : null
              return (
                <button
                  key={p.user_id}
                  onClick={() => setRecordFor(p)}
                  className="flex items-center gap-3 rounded-lg border border-tm-border bg-tm-surface p-3 text-left transition-colors hover:bg-tm-surface-hover"
                >
                  <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-tm-primary/15 text-sm font-bold text-tm-primary">
                    {p.profile_picture_url
                      ? <img src={p.profile_picture_url} alt="" className="h-full w-full object-cover" />
                      : p.name.split(' ').map((n) => n[0]).slice(0, 2).join('')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-tm-text-1">{p.name}</p>
                    <p className="truncate text-xs text-tm-text-3">{p.squad || 'No squad'}</p>
                  </div>
                  {lf ? (
                    <div className="flex flex-shrink-0 items-center gap-2">
                      {fr?.stale && <span className="text-xs font-medium text-[#E05757]">retest</span>}
                      <span className={`rounded-full px-2.5 py-1 text-sm font-bold ${scoreTone(lf.score)}`}>{lf.score}</span>
                    </div>
                  ) : (
                    <span className="flex-shrink-0 rounded-full bg-tm-bg px-2.5 py-1 text-xs font-medium text-tm-text-3">No test</span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Record / history modal (reuses the shared FitnessTests component) */}
      {recordFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => { setRecordFor(null); load() }}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl border border-tm-border bg-tm-surface p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-tm-text-1">
                <TrendingUp className="h-5 w-5 text-tm-secondary" /> {recordFor.name}
              </h3>
              <button onClick={() => { setRecordFor(null); load() }} className="rounded-full p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <FitnessTests key={recordFor.user_id} playerId={recordFor.user_id} />
          </div>
        </div>
      )}
    </Layout>
  )
}
