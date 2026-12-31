'use client'

/**
 * SelectedTeamModal — the full "Selected Team" screen the coach sees, made
 * self-contained so any role (players, club captain, admin, physio…) can view
 * the same rich squad sheet for a fixture. Fetches the selection itself from
 * /api/fixtures/team-selection?matchId=… (that endpoint only needs the viewer
 * to be signed in), so a player can see the whole team even when they are not
 * in it.
 *
 * Pass canDownload only for roles the squad-pdf endpoint allows
 * (coach / asst_coach / admin / data_admin); the button 403s otherwise.
 */

import { useEffect, useState } from 'react'
import { X, Check, Users, Trophy, Download, Shield } from 'lucide-react'

interface Sel {
  player_id: string
  player_name?: string
  position?: string | null
  jersey_number?: number | null
  is_starting?: boolean
  is_substitute?: boolean
  is_captain?: boolean
  is_assistant_captain?: boolean
  profile_picture_url?: string | null
}

interface MatchInfo {
  id: string
  opponent?: string
  match_date?: string
  venue?: string
  tournament_type?: string
}

const prettyPos = (p?: string | null) =>
  p ? String(p).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'N/A'

function PlayerRow({ s }: { s: Sel }) {
  return (
    <div className="rounded-lg border border-tm-border bg-tm-surface-hover/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <p className="truncate font-semibold text-tm-text-1">{s.player_name || 'Unknown Player'}</p>
            {s.is_captain && (
              <span className="inline-flex items-center gap-1 rounded-full bg-tm-primary px-2 py-0.5 text-xs font-bold text-tm-on-primary">
                <Trophy className="h-3 w-3" /> Captain
              </span>
            )}
            {s.is_assistant_captain && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-black">
                <Shield className="h-3 w-3" /> Vice
              </span>
            )}
          </div>
          <p className="text-sm capitalize text-tm-text-3">{prettyPos(s.position)}</p>
        </div>
        {s.jersey_number != null && (
          <span className="flex-shrink-0 rounded-full bg-tm-primary px-3 py-1 text-sm font-bold text-tm-on-primary">
            #{s.jersey_number}
          </span>
        )}
      </div>
    </div>
  )
}

export default function SelectedTeamModal({
  matchId,
  onClose,
  canDownload = false,
  matchHint,
}: {
  matchId: string
  onClose: () => void
  canDownload?: boolean
  matchHint?: { opponent?: string; match_date?: string }
}) {
  const [loading, setLoading] = useState(true)
  const [selections, setSelections] = useState<Sel[]>([])
  const [match, setMatch] = useState<MatchInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/fixtures/team-selection?matchId=${encodeURIComponent(matchId)}`, { cache: 'no-store' })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data?.error || 'Could not load the selected team')
        if (cancelled) return
        setSelections(Array.isArray(data.selections) ? data.selections : [])
        setMatch(data.match || null)
      } catch (e: any) {
        if (!cancelled) setError(e.message || 'Could not load the selected team')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [matchId])

  const starting = selections.filter((s) => s.is_starting && !s.is_substitute)
  const subs = selections.filter((s) => s.is_substitute)
  const opponent = match?.opponent || matchHint?.opponent
  const date = match?.match_date || matchHint?.match_date

  const download = async () => {
    setDownloading(true)
    try {
      const res = await fetch(`/api/fixtures/${matchId}/squad-pdf`, { cache: 'no-store' })
      if (!res.ok) return
      const blob = await res.blob()
      const disp = res.headers.get('Content-Disposition') || ''
      const m = disp.match(/filename="?([^"]+)"?/)
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = m?.[1] || 'squad-list.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-card border border-tm-border bg-tm-surface shadow-large"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 border-b border-tm-border bg-tm-surface p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-2xl font-bold text-tm-text-1">Selected Team</h2>
            <div className="flex items-center gap-2">
              {canDownload && selections.length > 0 && (
                <button
                  onClick={download}
                  disabled={downloading}
                  title="Download a shareable PDF of this squad"
                  className="inline-flex items-center rounded-[6px] bg-tm-primary px-4 py-2 font-semibold text-tm-on-primary transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Download className="mr-2 h-4 w-4" />
                  {downloading ? 'Preparing…' : 'Download Squad List'}
                </button>
              )}
              <button onClick={onClose} className="rounded-lg p-1.5 text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          {(opponent || date) && (
            <p className="mt-2 text-sm text-tm-text-3">
              {opponent ? `vs ${opponent}` : ''}{date ? ` — ${new Date(date).toLocaleDateString()}` : ''}
            </p>
          )}
        </div>

        <div className="p-6">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-tm-primary" />
            </div>
          ) : error ? (
            <div className="py-12 text-center text-tm-text-3">
              <p className="text-lg font-semibold">Couldn’t load the team</p>
              <p className="mt-2 text-sm">{error}</p>
            </div>
          ) : selections.length === 0 ? (
            <div className="py-12 text-center text-tm-text-3">
              <Users className="mx-auto mb-4 h-16 w-16 text-tm-text-3" />
              <p className="text-lg font-semibold">No team selected yet</p>
              <p className="mt-2 text-sm">The coach has not selected a team for this fixture</p>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h3 className="mb-4 flex items-center gap-2 text-lg font-bold text-tm-text-1">
                  <Check className="h-5 w-5 text-success" />
                  Starting Lineup ({starting.length})
                </h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {starting.map((s) => <PlayerRow key={s.player_id} s={s} />)}
                </div>
              </div>

              {subs.length > 0 && (
                <div>
                  <h3 className="mb-4 flex items-center gap-2 text-lg font-bold text-tm-text-1">
                    <Users className="h-5 w-5 text-tm-primary" />
                    Substitutes ({subs.length})
                  </h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {subs.map((s) => <PlayerRow key={s.player_id} s={s} />)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
