'use client'

import { TrendingUp, TrendingDown, Minus, X, ArrowRightLeft, AlertTriangle } from 'lucide-react'
import { initials } from './TeamPitchView'
import type { PlayerRating, PlayerStats } from '../lib/playerRating'

type RatingWithStats = PlayerRating & { stats: PlayerStats }

interface Player {
  user_id: string
  name: string
  profile_picture_url?: string | null
  players: { position: string; jersey_number?: number }
}

interface Side {
  player: Player
  rating?: RatingWithStats
}

interface Props {
  incoming: Side
  outgoing: Side
  slotLabel: string
  unit: 'forwards' | 'backs'
  fit: 'natural' | 'unit' | 'out'
  incomingFlag: 'injured' | 'unavailable' | null
  teamSelections: Map<string, { player_id: string; is_starting: boolean; is_substitute: boolean }>
  ratings: Record<string, RatingWithStats>
  onConfirm: () => void
  onCancel: () => void
  /** Pure head-to-head comparison (no swap): hides slot/swap framing and the
   *  Confirm action, leaving a neutral two-player stat comparison. */
  compareOnly?: boolean
}

// A single comparison row. `lowerIsBetter` flips the colour logic (error rate).
type Metric = {
  key: string
  label: string
  value: (r?: RatingWithStats) => number | null
  fmt: (v: number | null) => string
  lowerIsBetter?: boolean
}

function tackleRate(r?: RatingWithStats): number | null {
  if (!r) return null
  const t = r.stats.tackles_made + r.stats.tackles_missed
  return t > 0 ? Math.round((r.stats.tackles_made / t) * 100) : null
}

const METRICS: Metric[] = [
  { key: 'overall', label: 'Form rating', value: (r) => r?.overall_rating ?? null, fmt: (v) => (v == null ? '–' : `${v}`) },
  { key: 'tackle', label: 'Tackle rate', value: tackleRate, fmt: (v) => (v == null ? '–' : `${v}%`) },
  { key: 'carries', label: 'Carries / 80', value: (r) => r?.normalized_stats.carries_per_80 ?? null, fmt: (v) => (v == null ? '–' : v.toFixed(1)) },
  { key: 'tries', label: 'Tries / 80', value: (r) => r?.normalized_stats.tries_per_80 ?? null, fmt: (v) => (v == null ? '–' : v.toFixed(2)) },
  { key: 'errors', label: 'Error rate / 80', value: (r) => r?.normalized_stats.errors_per_80 ?? null, fmt: (v) => (v == null ? '–' : v.toFixed(2)), lowerIsBetter: true },
  { key: 'fitness', label: 'Fitness', value: (r) => r?.stats.recent_fitness ?? null, fmt: (v) => (v == null ? '–' : `${v}`) },
  { key: 'attendance', label: 'Attendance', value: (r) => r?.stats.attendance_rate ?? null, fmt: (v) => (v == null ? '–' : `${v}%`) },
  { key: 'caps', label: 'Appearances', value: (r) => r?.stats.caps ?? null, fmt: (v) => (v == null ? '–' : `${v}`) },
]

function Avatar({ p }: { p: Player }) {
  return (
    <div className="h-12 w-12 overflow-hidden rounded-full bg-gradient-to-br from-sky-400 to-cyan-700">
      {p.profile_picture_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.profile_picture_url} alt={p.name} className="h-full w-full object-cover object-top" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-sm font-bold text-white">{initials(p.name)}</div>
      )}
    </div>
  )
}

export default function SubstitutionPanel({
  incoming, outgoing, slotLabel, unit, fit, incomingFlag, teamSelections, ratings, onConfirm, onCancel, compareOnly = false,
}: Props) {
  // Team + unit average overall rating, before vs after the swap.
  const starterIds = Array.from(teamSelections.values())
    .filter((s) => s.is_starting && !s.is_substitute)
    .map((s) => s.player_id)

  const ratingOf = (id: string) => ratings[id]?.overall_rating
  const mean = (ids: string[]) => {
    const vals = ids.map(ratingOf).filter((v): v is number => typeof v === 'number')
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  }
  const afterIds = starterIds.filter((id) => id !== outgoing.player.user_id).concat(incoming.player.user_id)

  const teamBefore = mean(starterIds)
  const teamAfter = mean(afterIds)
  const unitBefore = mean(starterIds.filter((id) => ratings[id]?.stats.category === unit))
  const unitAfter = mean(afterIds.filter((id) => ratings[id]?.stats.category === unit))

  const fmt1 = (v: number | null) => (v == null ? '–' : v.toFixed(1))
  const delta = (a: number | null, b: number | null) => (a == null || b == null ? null : b - a)

  // Build a plain-language summary from the biggest swings.
  const gains: string[] = []
  const losses: string[] = []
  for (const m of METRICS) {
    if (m.key === 'overall') continue
    const iv = m.value(incoming.rating)
    const ov = m.value(outgoing.rating)
    if (iv == null || ov == null || iv === ov) continue
    const better = m.lowerIsBetter ? iv < ov : iv > ov
    const word = m.label.toLowerCase().replace(' / 80', '').replace(' (recent)', '')
    ;(better ? gains : losses).push(word)
  }
  const inName = incoming.player.name.split(' ')[0]
  const outName = outgoing.player.name.split(' ')[0]
  const teamDelta = delta(teamBefore, teamAfter)
  const summaryLines: string[] = []
  const ovIn = incoming.rating?.overall_rating
  const ovOut = outgoing.rating?.overall_rating
  if (ovIn != null && ovOut != null) {
    const diff = ovIn - ovOut
    summaryLines.push(
      diff === 0
        ? `${inName} and ${outName} rate the same overall (${ovIn}).`
        : `${inName} rates ${Math.abs(diff)} ${diff > 0 ? 'higher' : 'lower'} than ${outName} overall (${ovIn} vs ${ovOut}).`
    )
  } else {
    summaryLines.push(`Limited match data for one or both players — treat this comparison as low confidence.`)
  }
  if (gains.length) summaryLines.push(`Gains: ${gains.slice(0, 3).join(', ')}.` + (losses.length ? ` Trade-off: ${losses.slice(0, 3).join(', ')}.` : ''))
  const risks: string[] = []
  if (fit === 'out') risks.push(`${inName} is out of position at ${slotLabel} (different unit)`)
  else if (fit === 'unit') risks.push(`${inName} would cover ${slotLabel}, not their usual slot`)
  if (incomingFlag === 'injured') risks.push(`${inName} is flagged injured`)
  if (incomingFlag === 'unavailable') risks.push(`${inName} is marked unavailable for this fixture`)
  if (incoming.rating?.confidence === 'low') risks.push(`${inName} has limited data (low confidence)`)
  if (!compareOnly && risks.length) summaryLines.push(`Risks: ${risks.join('; ')}.`)
  else if (!compareOnly && teamDelta != null) summaryLines.push(`Team average rating moves ${fmt1(teamBefore)} → ${fmt1(teamAfter)}.`)

  return (
    <div className="fixed inset-0 z-[55] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onCancel}>
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-tm-border bg-tm-surface shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-tm-border bg-tm-surface-hover px-5 py-3">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5 text-tm-primary" />
            <h2 className="text-base font-bold text-tm-text-1">{compareOnly ? 'Player comparison' : 'Substitution analysis'}</h2>
          </div>
          <button onClick={onCancel} className="text-tm-text-3 hover:text-tm-text-1"><X className="h-5 w-5" /></button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          {!compareOnly && (
            <p className="mb-3 text-center text-xs font-medium uppercase tracking-wide text-tm-text-3">
              Proposed at {slotLabel}
            </p>
          )}

          {/* Player headers */}
          <div className="mb-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <div className="flex flex-col items-center gap-1 rounded-lg bg-tm-surface-hover p-3">
              <Avatar p={outgoing.player} />
              <div className="text-center text-sm font-semibold text-tm-text-1">{outgoing.player.name}</div>
              {!compareOnly && <div className="text-[11px] uppercase text-tm-text-3">Out</div>}
            </div>
            <ArrowRightLeft className="h-5 w-5 text-tm-text-3" />
            <div className={`flex flex-col items-center gap-1 rounded-lg p-3 ${compareOnly ? 'bg-tm-surface-hover' : 'bg-tm-primary/10 ring-1 ring-tm-primary/30'}`}>
              <Avatar p={incoming.player} />
              <div className="text-center text-sm font-semibold text-tm-text-1">{incoming.player.name}</div>
              {!compareOnly && <div className="text-[11px] uppercase text-tm-primary">In</div>}
            </div>
          </div>

          {/* Metric rows */}
          <div className="overflow-hidden rounded-lg border border-tm-border">
            {METRICS.map((m, i) => {
              const ov = m.value(outgoing.rating)
              const iv = m.value(incoming.rating)
              const d = delta(ov, iv)
              let better: boolean | null = null
              if (d != null && d !== 0) better = m.lowerIsBetter ? d < 0 : d > 0
              const color = better == null ? 'text-tm-text-3' : better ? 'text-success' : 'text-[#E05757]'
              const Icon = better == null ? Minus : better ? TrendingUp : TrendingDown
              return (
                <div key={m.key} className={`grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-2 ${i % 2 ? 'bg-tm-surface' : 'bg-tm-surface-hover'} ${m.key === 'overall' ? 'font-bold' : ''}`}>
                  <div className="text-right text-sm text-tm-text-1">{m.fmt(ov)}</div>
                  <div className="flex min-w-[130px] items-center justify-center gap-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-tm-text-3">{m.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-left text-sm">
                    <span className="text-tm-text-1">{m.fmt(iv)}</span>
                    {d != null && d !== 0 && (
                      <span className={`flex items-center gap-0.5 text-xs font-semibold ${color}`}>
                        <Icon className="h-3.5 w-3.5" />
                        {m.lowerIsBetter ? (d < 0 ? '' : '+') : (d > 0 ? '+' : '')}{m.key === 'tries' || m.key === 'carries' || m.key === 'errors' ? d.toFixed(2) : Math.round(d)}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <p className="mt-1 text-center text-[10px] text-tm-text-3">Lower error rate is better. Green = {incoming.player.name.split(' ')[0]} is stronger.</p>

          {/* Squad effect — swap-specific, hidden in a pure comparison */}
          {!compareOnly && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-tm-border bg-tm-surface-hover p-3">
              <div className="text-[11px] uppercase tracking-wide text-tm-text-3">Team avg rating</div>
              <div className="mt-0.5 flex items-center gap-2 text-sm font-bold text-tm-text-1">
                {fmt1(teamBefore)} <span className="text-tm-text-3">→</span> {fmt1(teamAfter)}
                {teamDelta != null && teamDelta !== 0 && (
                  <span className={teamDelta > 0 ? 'text-success' : 'text-[#E05757]'}>({teamDelta > 0 ? '+' : ''}{teamDelta.toFixed(1)})</span>
                )}
              </div>
            </div>
            <div className="rounded-lg border border-tm-border bg-tm-surface-hover p-3">
              <div className="text-[11px] uppercase tracking-wide text-tm-text-3 capitalize">{unit} avg rating</div>
              <div className="mt-0.5 flex items-center gap-2 text-sm font-bold text-tm-text-1">
                {fmt1(unitBefore)} <span className="text-tm-text-3">→</span> {fmt1(unitAfter)}
              </div>
            </div>
          </div>
          )}

          {/* Plain-language summary */}
          <div className="mt-4 rounded-lg border border-tm-border bg-tm-bg p-3">
            <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-tm-text-3">Summary</h3>
            <ul className="space-y-1 text-sm text-tm-text-2">
              {summaryLines.map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          </div>

          {(incomingFlag || fit === 'out') && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-tm-text-1">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
              <span>
                {incomingFlag === 'injured' && `${incoming.player.name} is flagged injured. `}
                {incomingFlag === 'unavailable' && `${incoming.player.name} is marked unavailable. `}
                {fit === 'out' && `This is an out-of-position selection. `}
                The rating advises — the final call is yours.
              </span>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-3 border-t border-tm-border bg-tm-surface p-4">
          {compareOnly ? (
            <button onClick={onCancel} className="flex-1 rounded-lg bg-tm-primary px-4 py-3 text-sm font-semibold text-tm-on-primary hover:opacity-90">
              Close
            </button>
          ) : (
            <>
              <button onClick={onConfirm} className="flex-1 rounded-lg bg-tm-primary px-4 py-3 text-sm font-semibold text-tm-on-primary hover:opacity-90">
                Confirm swap
              </button>
              <button onClick={onCancel} className="rounded-lg bg-tm-surface-hover px-5 py-3 text-sm font-semibold text-tm-text-1 hover:bg-tm-bg">
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
