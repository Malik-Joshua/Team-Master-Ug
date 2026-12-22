'use client'

import { useState } from 'react'
import { X, Upload, Download, CheckCircle2, AlertCircle } from 'lucide-react'
import { readTabularFile } from '@/lib/tabular-import'
import { toast } from '@/lib/toast'

interface PlayerOption { user_id: string; name: string }
interface Props {
  season: number
  seasonLabel: string
  players: PlayerOption[]
  onClose: () => void
  onImported: () => void
}

interface ParsedRow {
  name: string
  player_id: string | null
  caps: number; tries: number; tackles_made: number; minutes_played: number
  ball_carries: number; points: number; yellow_cards: number; red_cards: number
  training_sessions: number; training_present: number
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s\-]+/g, '_')
const toInt = (v: any) => Math.max(0, Math.floor(Number(String(v ?? '').replace(/[^0-9.\-]/g, '')) || 0))

const FIELD_ALIASES: Record<string, string[]> = {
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
const NUMERIC_FIELDS = Object.keys(FIELD_ALIASES) as (keyof typeof FIELD_ALIASES)[]

export default function LegacyImportModal({ season, seasonLabel, players, onClose, onImported }: Props) {
  const [rows, setRows] = useState<ParsedRow[]>([])
  const [fileName, setFileName] = useState('')
  const [parseError, setParseError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [results, setResults] = useState<{ saved: number; failed: number } | null>(null)

  const byName = new Map(players.map((p) => [p.name.trim().toLowerCase(), p.user_id]))

  function downloadTemplate() {
    const header = 'Name,Caps,Tries,Tackles,Minutes,Carries,Points,Yellow Cards,Red Cards,Training Sessions,Sessions Attended'
    const example = 'John Okello,112,40,350,2100,120,200,4,1,180,150'
    const blob = new Blob([`${header}\n${example}\n`], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `legacy-player-stats-${seasonLabel.replace(/\//g, '-')}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function onFile(file: File) {
    setParseError(null); setResults(null); setFileName(file.name)
    try {
      const raw = await readTabularFile(file)
      if (raw.length < 2) { setParseError('The file needs a header row and at least one player row.'); setRows([]); return }
      const header = raw[0].map((h) => norm(String(h || '')))
      const nameIdx = header.findIndex((h) => ['name', 'player', 'player_name', 'full_name'].includes(h))
      if (nameIdx < 0) { setParseError('Could not find a "Name" column.'); setRows([]); return }
      const fieldIdx: Record<string, number> = {}
      for (const f of NUMERIC_FIELDS) fieldIdx[f] = header.findIndex((h) => FIELD_ALIASES[f].includes(h))

      const out: ParsedRow[] = []
      for (const r of raw.slice(1)) {
        const name = String(r[nameIdx] || '').trim()
        if (!name) continue
        const row: any = { name, player_id: byName.get(name.toLowerCase()) || null }
        for (const f of NUMERIC_FIELDS) row[f] = fieldIdx[f] >= 0 ? toInt(r[fieldIdx[f]]) : 0
        out.push(row as ParsedRow)
      }
      if (out.length === 0) { setParseError('No player rows found under the header.'); setRows([]); return }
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
        const res = await fetch('/api/legacy/player-stats', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...r, player_name: r.name, season_year: season }),
        })
        if (res.ok) saved++; else failed++
      } catch { failed++ }
    }
    setResults({ saved, failed })
    setImporting(false)
    if (saved > 0) { toast(`Imported ${saved} player record${saved === 1 ? '' : 's'} for ${seasonLabel}.`, 'success'); onImported() }
    if (failed > 0 && saved === 0) toast('Import failed — check the file and that migration 070 is run.', 'error')
  }

  const matched = rows.filter((r) => r.player_id).length

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-card bg-tm-surface border border-tm-border shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-tm-border sticky top-0 bg-tm-surface">
          <h2 className="font-semibold text-tm-text-1 flex items-center gap-2"><Upload className="w-5 h-5 text-tm-secondary" /> Import legacy player stats — {seasonLabel}</h2>
          <button onClick={onClose} className="text-tm-text-3 hover:text-tm-text-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-tm-text-3">
            Upload a CSV or Excel file of players&apos; stats for <strong className="text-tm-text-2">{seasonLabel}</strong>. A row is linked to an existing player when its name matches exactly; otherwise it&apos;s kept as an unlinked name you can link later.
          </p>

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
              <div className="text-xs text-tm-text-3">{rows.length} row{rows.length === 1 ? '' : 's'} · {matched} linked to a player · {rows.length - matched} unlinked</div>
              <div className="overflow-x-auto border border-tm-border rounded-[6px] max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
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
