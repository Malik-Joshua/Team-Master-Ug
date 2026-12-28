'use client'

import { useState } from 'react'
import { X, Upload, Download, CheckCircle2, AlertCircle } from 'lucide-react'
import { readTabularFile } from '@/lib/tabular-import'
import { seasonSpanLabel } from '@/lib/season'
import { toast } from '@/lib/toast'

export type LegacyImportCategory = 'players' | 'club' | 'fixtures'

interface PlayerOption { user_id: string; name: string }
interface Props {
  category?: LegacyImportCategory
  season: number
  seasonYears: number[]
  seasonMonth: string | null
  players: PlayerOption[]
  onClose: () => void
  onImported: () => void
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s\-]+/g, '_')
const toInt = (v: any) => Math.max(0, Math.floor(Number(String(v ?? '').replace(/[^0-9.\-]/g, '')) || 0))
const toText = (v: any) => String(v ?? '').trim()

// Pull a 4-digit start year out of a season cell ("2023", "2023/24",
// "2023-2024" → 2023), or null when the cell has no year (→ use the chosen
// season as the fallback at import time).
function toSeasonYearOrNull(v: any): number | null {
  const m = String(v ?? '').match(/\d{4}/)
  return m ? parseInt(m[0], 10) : null
}

// Coerce a date cell to YYYY-MM-DD (accepts that form, or anything Date can parse)
function toISODate(v: any): string {
  const s = String(v ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

// ── Player stats ──────────────────────────────────────────────────────────────
const PLAYER_ALIASES: Record<string, string[]> = {
  caps: ['caps', 'appearances', 'apps', 'games', 'matches', 'games_played'],
  tries: ['tries', 'tries_scored', 'try'],
  tackles_made: ['tackles', 'tackles_made', 'tackle'],
  minutes_played: ['minutes', 'minutes_played', 'mins'],
  ball_carries: ['carries', 'ball_carries', 'carry'],
  points: ['points', 'pts'],
  yellow_cards: ['yellow_cards', 'yellows', 'yellow', 'yc'],
  red_cards: ['red_cards', 'reds', 'red', 'rc'],
  training_sessions: ['training_sessions', 'sessions', 'trainings'],
  training_present: ['sessions_attended', 'present', 'attended', 'training_present'],
}
const PLAYER_FIELDS = Object.keys(PLAYER_ALIASES)

// ── Club record ───────────────────────────────────────────────────────────────
const CLUB_ALIASES: Record<string, string[]> = {
  played: ['played', 'p', 'games', 'matches', 'games_played'],
  won: ['won', 'w', 'wins'],
  drawn: ['drawn', 'd', 'draws', 'draw'],
  lost: ['lost', 'l', 'losses'],
  points_for: ['points_for', 'pf', 'pts_for'],
  points_against: ['points_against', 'pa', 'pts_against'],
  tries_for: ['tries_for', 'tf'],
  tries_against: ['tries_against', 'ta'],
}
const CLUB_FIELDS = Object.keys(CLUB_ALIASES)

// ── Past fixtures ─────────────────────────────────────────────────────────────
const TOURNAMENTS = ['uganda_cup', 'league', 'sevens', 'friendly']
const RESULTS = ['win', 'loss', 'draw']

type AnyRow = Record<string, any>

export default function LegacyImportModal({ category = 'players', season, seasonYears, seasonMonth, players, onClose, onImported }: Props) {
  const [rows, setRows] = useState<AnyRow[]>([])
  const [fileName, setFileName] = useState('')
  const [parseError, setParseError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [results, setResults] = useState<{ saved: number; failed: number } | null>(null)
  // The season the user is recording for (defaults to the page's season, but
  // can be changed here at import time). Club/fixtures rows that carry their own
  // Season column override it; blank ones fall back to this.
  const [selectedSeason, setSelectedSeason] = useState<number>(season)
  const years = seasonYears.length ? seasonYears : [season]
  const seasonLabel = seasonSpanLabel(seasonMonth, selectedSeason)

  const byName = new Map(players.map((p) => [p.name.trim().toLowerCase(), p.user_id]))

  const CONFIG = {
    players: {
      title: 'Import legacy player stats',
      endpoint: '/api/legacy/player-stats',
      blurb: <>Upload a CSV or Excel file of players&apos; stats for <strong className="text-tm-text-2">{seasonLabel}</strong>. A row is linked to an existing player when its name matches exactly; otherwise it&apos;s kept as an unlinked name you can link later.</>,
      templateName: `legacy-player-stats-${seasonLabel.replace(/\//g, '-')}.csv`,
      templateHeader: 'Name,Caps,Tries,Tackles,Minutes,Carries,Points,Yellow Cards,Red Cards,Training Sessions,Sessions Attended',
      templateExample: 'John Okello,112,40,350,2100,120,200,4,1,180,150',
    },
    club: {
      title: 'Import legacy club record',
      endpoint: '/api/legacy/club-stats',
      blurb: <>Upload a CSV or Excel file of the club&apos;s season record. Each row is one season — include a <strong className="text-tm-text-2">Season</strong> column (start year, e.g. 2023) per row, or leave it blank to use <strong className="text-tm-text-2">{seasonLabel}</strong>.</>,
      templateName: `legacy-club-record.csv`,
      templateHeader: 'Season,Played,Won,Drawn,Lost,Points For,Points Against,Tries For,Tries Against,Honours',
      templateExample: '2023,18,12,2,4,420,260,55,30,League runners-up',
    },
    fixtures: {
      title: 'Import legacy past fixtures',
      endpoint: '/api/legacy/matches',
      blurb: <>Upload a CSV or Excel file of past fixtures. Each row is one match. Competition is one of uganda_cup, league, sevens, friendly. Leave <strong className="text-tm-text-2">Result</strong> blank to derive it from the scores. Season defaults to <strong className="text-tm-text-2">{seasonLabel}</strong> when not given.</>,
      templateName: `legacy-past-fixtures.csv`,
      templateHeader: 'Date,Opponent,Competition,Result,Our Score,Opponent Score,Venue,Season,Notes',
      templateExample: '2023-10-14,Kobs RFC,league,win,27,15,Kings Park,2023,',
    },
  }[category]

  function downloadTemplate() {
    const blob = new Blob([`${CONFIG.templateHeader}\n${CONFIG.templateExample}\n`], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = CONFIG.templateName
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function onFile(file: File) {
    setParseError(null); setResults(null); setFileName(file.name)
    try {
      const raw = await readTabularFile(file)
      if (raw.length < 2) { setParseError('The file needs a header row and at least one data row.'); setRows([]); return }
      const header = raw[0].map((h) => norm(String(h || '')))
      const col = (aliases: string[]) => header.findIndex((h) => aliases.includes(h))
      const seasonIdx = col(['season', 'season_year', 'year'])

      let out: AnyRow[] = []

      if (category === 'players') {
        const nameIdx = col(['name', 'player', 'player_name', 'full_name'])
        if (nameIdx < 0) { setParseError('Could not find a "Name" column.'); setRows([]); return }
        const fieldIdx: Record<string, number> = {}
        for (const f of PLAYER_FIELDS) fieldIdx[f] = col(PLAYER_ALIASES[f])
        for (const r of raw.slice(1)) {
          const name = toText(r[nameIdx]); if (!name) continue
          const row: AnyRow = { name, player_id: byName.get(name.toLowerCase()) || null }
          for (const f of PLAYER_FIELDS) row[f] = fieldIdx[f] >= 0 ? toInt(r[fieldIdx[f]]) : 0
          out.push(row)
        }
      } else if (category === 'club') {
        const fieldIdx: Record<string, number> = {}
        for (const f of CLUB_FIELDS) fieldIdx[f] = col(CLUB_ALIASES[f])
        const honoursIdx = col(['honours', 'honors', 'trophies', 'achievements'])
        if (CLUB_FIELDS.every((f) => fieldIdx[f] < 0)) { setParseError('Could not find any record columns (Played, Won, Drawn, Lost…).'); setRows([]); return }
        for (const r of raw.slice(1)) {
          const hasAny = CLUB_FIELDS.some((f) => fieldIdx[f] >= 0 && toText(r[fieldIdx[f]]) !== '')
          const honours = honoursIdx >= 0 ? toText(r[honoursIdx]) : ''
          if (!hasAny && !honours) continue
          const row: AnyRow = { season_year: seasonIdx >= 0 ? toSeasonYearOrNull(r[seasonIdx]) : null, honours: honours || null }
          for (const f of CLUB_FIELDS) row[f] = fieldIdx[f] >= 0 ? toInt(r[fieldIdx[f]]) : 0
          out.push(row)
        }
      } else {
        // fixtures
        const dateIdx = col(['date', 'match_date', 'played_on'])
        const oppIdx = col(['opponent', 'opposition', 'vs', 'against', 'team'])
        if (dateIdx < 0 || oppIdx < 0) { setParseError('Could not find "Date" and "Opponent" columns.'); setRows([]); return }
        const compIdx = col(['competition', 'tournament', 'tournament_type', 'comp'])
        const resIdx = col(['result', 'outcome'])
        const ourIdx = col(['our_score', 'score_our_team', 'score_for', 'for', 'our'])
        const oppScoreIdx = col(['opponent_score', 'score_opponent', 'score_against', 'against', 'their'])
        const venueIdx = col(['venue', 'ground', 'location'])
        const notesIdx = col(['notes', 'note', 'comment'])
        for (const r of raw.slice(1)) {
          const match_date = toISODate(r[dateIdx])
          const opponent = toText(r[oppIdx])
          if (!match_date || !opponent) continue
          const score_our_team = ourIdx >= 0 ? toInt(r[ourIdx]) : 0
          const score_opponent = oppScoreIdx >= 0 ? toInt(r[oppScoreIdx]) : 0
          let result = resIdx >= 0 ? norm(toText(r[resIdx])) : ''
          if (!RESULTS.includes(result)) {
            result = score_our_team > score_opponent ? 'win' : score_our_team < score_opponent ? 'loss' : score_our_team || score_opponent ? 'draw' : ''
          }
          let tournament_type = compIdx >= 0 ? norm(toText(r[compIdx])) : 'friendly'
          if (!TOURNAMENTS.includes(tournament_type)) tournament_type = 'friendly'
          out.push({
            match_date, opponent, tournament_type,
            result: result || null,
            score_our_team, score_opponent,
            venue: venueIdx >= 0 ? (toText(r[venueIdx]) || null) : null,
            notes: notesIdx >= 0 ? (toText(r[notesIdx]) || null) : null,
            season_year: seasonIdx >= 0 ? toSeasonYearOrNull(r[seasonIdx]) : null,
          })
        }
      }

      if (out.length === 0) { setParseError('No data rows found under the header.'); setRows([]); return }
      setRows(out)
    } catch (e: any) {
      setParseError(e?.message || 'Could not read that file.'); setRows([])
    }
  }

  async function runImport() {
    if (rows.length === 0) return
    setImporting(true); setResults(null)
    let saved = 0, failed = 0
    for (const r of rows) {
      try {
        // Resolve the season: players always use the chosen season; club/fixtures
        // use their own Season column when present, else fall back to it.
        const season_year = category === 'players' ? selectedSeason : (r.season_year ?? selectedSeason)
        const body = category === 'players'
          ? { ...r, player_name: r.name, season_year }
          : { ...r, season_year }
        const res = await fetch(CONFIG.endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (res.ok) saved++; else failed++
      } catch { failed++ }
    }
    setResults({ saved, failed })
    setImporting(false)
    if (saved > 0) { toast(`Imported ${saved} record${saved === 1 ? '' : 's'}.`, 'success'); onImported() }
    if (failed > 0 && saved === 0) toast('Import failed — check the file and that migration 070 is run.', 'error')
  }

  const matched = category === 'players' ? rows.filter((r) => r.player_id).length : 0

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-card bg-tm-surface border border-tm-border shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-tm-border sticky top-0 bg-tm-surface">
          <h2 className="font-semibold text-tm-text-1 flex items-center gap-2"><Upload className="w-5 h-5 text-tm-secondary" /> {CONFIG.title} — {seasonLabel}</h2>
          <button onClick={onClose} className="text-tm-text-3 hover:text-tm-text-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-tm-text-3">{CONFIG.blurb}</p>

          {/* Season to record for — defaults to the page's season, change here. */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm font-medium text-tm-text-2">Recording for season</label>
            <select
              value={selectedSeason}
              onChange={(e) => setSelectedSeason(parseInt(e.target.value, 10))}
              className="rounded-[6px] bg-tm-surface border border-tm-border text-tm-text-1 text-sm px-3 py-1.5"
            >
              {years.map((y) => <option key={y} value={y}>{seasonSpanLabel(seasonMonth, y)}</option>)}
            </select>
            {category !== 'players' && <span className="text-xs text-tm-text-3">— rows with their own Season column keep that season</span>}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 cursor-pointer rounded-[6px] bg-tm-secondary text-tm-on-secondary px-4 py-2 text-sm font-medium hover:opacity-90">
              <Upload className="w-4 h-4" /> Choose file
              <input type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f) }} />
            </label>
            <button onClick={downloadTemplate} className="inline-flex items-center gap-2 text-sm text-tm-text-2 hover:text-tm-secondary"><Download className="w-4 h-4" /> Template</button>
            {fileName && <span className="text-xs text-tm-text-3">{fileName}</span>}
          </div>

          {parseError && (
            <div className="bg-[#E05757]/10 border border-[#E05757]/30 text-[#E05757] rounded-[6px] px-3 py-2 text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {parseError}</div>
          )}

          {rows.length > 0 && (
            <>
              <div className="text-xs text-tm-text-3">
                {rows.length} row{rows.length === 1 ? '' : 's'}
                {category === 'players' && <> · {matched} linked to a player · {rows.length - matched} unlinked</>}
              </div>
              <div className="overflow-x-auto border border-tm-border rounded-[6px] max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  {category === 'players' && (
                    <>
                      <thead className="sticky top-0 bg-tm-surface-hover"><tr className="text-left text-xs text-tm-text-3 uppercase">
                        <th className="px-3 py-2">Player</th><th className="px-3 py-2">Caps</th><th className="px-3 py-2">Tries</th><th className="px-3 py-2">Tackles</th><th className="px-3 py-2">Att.</th>
                      </tr></thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i} className="border-t border-tm-border/50">
                            <td className="px-3 py-1.5 text-tm-text-1">{r.name}{!r.player_id && <span className="ml-1.5 text-[10px] text-warning">(unlinked)</span>}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.caps}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.tries}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.tackles_made}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.training_sessions ? `${r.training_present}/${r.training_sessions}` : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  )}
                  {category === 'club' && (
                    <>
                      <thead className="sticky top-0 bg-tm-surface-hover"><tr className="text-left text-xs text-tm-text-3 uppercase">
                        <th className="px-3 py-2">Season</th><th className="px-3 py-2">P</th><th className="px-3 py-2">W</th><th className="px-3 py-2">D</th><th className="px-3 py-2">L</th><th className="px-3 py-2">PF</th><th className="px-3 py-2">PA</th><th className="px-3 py-2">Honours</th>
                      </tr></thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i} className="border-t border-tm-border/50">
                            <td className="px-3 py-1.5 text-tm-text-1">{seasonSpanLabel(seasonMonth, r.season_year ?? selectedSeason)}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.played}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.won}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.drawn}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.lost}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.points_for}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.points_against}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.honours || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  )}
                  {category === 'fixtures' && (
                    <>
                      <thead className="sticky top-0 bg-tm-surface-hover"><tr className="text-left text-xs text-tm-text-3 uppercase">
                        <th className="px-3 py-2">Date</th><th className="px-3 py-2">Opponent</th><th className="px-3 py-2">Comp</th><th className="px-3 py-2">Result</th><th className="px-3 py-2">Score</th>
                      </tr></thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={i} className="border-t border-tm-border/50">
                            <td className="px-3 py-1.5 text-tm-text-1">{r.match_date}</td>
                            <td className="px-3 py-1.5 text-tm-text-1">{r.opponent}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{String(r.tournament_type).replace(/_/g, ' ')}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.result || <span className="text-warning">?</span>}</td>
                            <td className="px-3 py-1.5 text-tm-text-2">{r.score_our_team}–{r.score_opponent}</td>
                          </tr>
                        ))}
                      </tbody>
                    </>
                  )}
                </table>
              </div>

              {results ? (
                <div className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="w-4 h-4" /> Imported {results.saved}{results.failed ? ` · ${results.failed} failed` : ''}. You can close this.</div>
              ) : (
                <button onClick={runImport} disabled={importing}
                  className="inline-flex items-center gap-2 rounded-[6px] bg-tm-secondary text-tm-on-secondary px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50">
                  <Upload className="w-4 h-4" /> {importing ? 'Importing…' : `Import ${rows.length} record${rows.length === 1 ? '' : 's'}`}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
