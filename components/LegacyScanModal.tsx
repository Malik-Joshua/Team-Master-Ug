'use client'

import { useState } from 'react'
import { X, ScanLine, Sparkles, Upload, CheckCircle2, AlertCircle, Trash2 } from 'lucide-react'
import { toast } from '@/lib/toast'

interface PlayerOption { user_id: string; name: string }
interface Props {
  season: number
  seasonLabel: string
  players: PlayerOption[]
  onClose: () => void
  onApplied: () => void
}

type Category = 'player_stats' | 'club_record'

const PLAYER_COLS: { key: string; label: string }[] = [
  { key: 'caps', label: 'Caps' }, { key: 'tries', label: 'Tries' }, { key: 'tackles_made', label: 'Tackles' },
  { key: 'minutes_played', label: 'Mins' }, { key: 'ball_carries', label: 'Carries' }, { key: 'points', label: 'Pts' },
  { key: 'yellow_cards', label: 'YC' }, { key: 'red_cards', label: 'RC' },
  { key: 'training_sessions', label: 'Sessions' }, { key: 'training_present', label: 'Attended' },
]
const CLUB_COLS: { key: string; label: string }[] = [
  { key: 'played', label: 'Played' }, { key: 'won', label: 'Won' }, { key: 'drawn', label: 'Drawn' }, { key: 'lost', label: 'Lost' },
  { key: 'points_for', label: 'Points for' }, { key: 'points_against', label: 'Points against' },
  { key: 'tries_for', label: 'Tries for' }, { key: 'tries_against', label: 'Tries against' },
]
const toInt = (v: any) => Math.max(0, Math.floor(Number(v) || 0))
const inputCls = 'w-full rounded-[5px] bg-tm-surface border border-tm-border px-2 py-1 text-sm text-tm-text-1 focus:border-tm-secondary focus:outline-none'

export default function LegacyScanModal({ season, seasonLabel, players, onClose, onApplied }: Props) {
  const [category, setCategory] = useState<Category>('player_stats')
  const [dataUrl, setDataUrl] = useState<string>('')
  const [fileName, setFileName] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [provider, setProvider] = useState<string | null>(null)
  const [playerRows, setPlayerRows] = useState<any[]>([])
  const [clubRow, setClubRow] = useState<any | null>(null)
  const [done, setDone] = useState(false)

  const byName = new Map(players.map((p) => [p.name.trim().toLowerCase(), p.user_id]))

  function onFile(file: File) {
    setError(null)
    if (!file.type.startsWith('image/')) { setError('Please choose an image (JPG, PNG or WebP).'); return }
    const reader = new FileReader()
    reader.onload = () => { setDataUrl(String(reader.result)); setFileName(file.name); setPlayerRows([]); setClubRow(null); setDone(false) }
    reader.readAsDataURL(file)
  }

  async function extract() {
    if (!dataUrl) return
    setExtracting(true); setError(null); setProvider(null)
    try {
      const res = await fetch('/api/legacy/extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, category, season_year: season }),
      })
      const j = await res.json()
      if (!res.ok) { setError(j.error || 'Extraction failed.'); return }
      setProvider(j.provider || null)
      if (category === 'club_record') {
        setClubRow(j.row || {})
      } else {
        const rows = (j.rows || []).map((r: any) => ({ ...r, player_id: byName.get(String(r.name || '').trim().toLowerCase()) || null }))
        setPlayerRows(rows)
        if (rows.length === 0) setError('No player rows were found in that image. Try a clearer scan.')
      }
    } catch (e: any) {
      setError(e?.message || 'Extraction failed.')
    } finally { setExtracting(false) }
  }

  function setPlayerCell(i: number, key: string, value: string) {
    setPlayerRows((rows) => rows.map((r, idx) => idx === i ? { ...r, [key]: key === 'name' ? value : toInt(value) } : r))
  }
  function removeRow(i: number) { setPlayerRows((rows) => rows.filter((_, idx) => idx !== i)) }

  async function apply() {
    setApplying(true)
    try {
      if (category === 'club_record') {
        const res = await fetch('/api/legacy/club-stats', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...clubRow, season_year: season }),
        })
        if (!res.ok) { toast('Could not save the club record.', 'error'); return }
        toast(`Saved the club's ${seasonLabel} record from the scan.`, 'success')
      } else {
        const valid = playerRows.filter((r) => String(r.name || '').trim())
        let saved = 0, failed = 0
        for (const r of valid) {
          const chosen = r.player_id || byName.get(String(r.name).trim().toLowerCase()) || null
          try {
            const res = await fetch('/api/legacy/player-stats', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...r, player_name: r.name, player_id: chosen, season_year: season }),
            })
            if (res.ok) saved++; else failed++
          } catch { failed++ }
        }
        if (saved === 0) { toast('Nothing could be saved — check the rows and migration 070.', 'error'); return }
        toast(`Applied ${saved} player record${saved === 1 ? '' : 's'}${failed ? ` · ${failed} failed` : ''} for ${seasonLabel}.`, 'success')
      }
      setDone(true)
      onApplied()
    } finally { setApplying(false) }
  }

  const hasReview = category === 'club_record' ? !!clubRow : playerRows.length > 0

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-card bg-tm-surface border border-tm-border shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-tm-border sticky top-0 bg-tm-surface z-10">
          <h2 className="font-semibold text-tm-text-1 flex items-center gap-2"><ScanLine className="w-5 h-5 text-tm-secondary" /> Scan a document — {seasonLabel}</h2>
          <button onClick={onClose} className="text-tm-text-3 hover:text-tm-text-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-tm-text-3">Upload a photo or scan of a historical sheet. The AI reads it into a draft you <strong className="text-tm-text-2">review and edit</strong> before anything is saved — nothing counts until you apply it.</p>

          {/* Category + upload */}
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">What&apos;s on the sheet?</label>
              <div className="flex items-center gap-1 rounded-[8px] bg-tm-surface-hover p-1">
                <button onClick={() => { setCategory('player_stats'); setPlayerRows([]); setClubRow(null); setError(null) }} className={`px-3 py-1.5 rounded-[6px] text-sm font-medium ${category === 'player_stats' ? 'bg-tm-secondary text-tm-on-secondary' : 'text-tm-text-2'}`}>Player stats</button>
                <button onClick={() => { setCategory('club_record'); setPlayerRows([]); setClubRow(null); setError(null) }} className={`px-3 py-1.5 rounded-[6px] text-sm font-medium ${category === 'club_record' ? 'bg-tm-secondary text-tm-on-secondary' : 'text-tm-text-2'}`}>Club record</button>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer rounded-[6px] border border-tm-border px-4 py-2 text-sm font-medium text-tm-text-2 hover:border-tm-secondary hover:text-tm-secondary">
              <Upload className="w-4 h-4" /> Choose image
              <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f) }} />
            </label>
            {fileName && <span className="text-xs text-tm-text-3">{fileName}</span>}
          </div>

          {dataUrl && (
            <div className="flex flex-wrap items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={dataUrl} alt="scan preview" className="max-h-40 rounded-[6px] border border-tm-border" />
              <button onClick={extract} disabled={extracting} className="inline-flex items-center gap-2 rounded-[6px] bg-tm-secondary text-tm-on-secondary px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50">
                <Sparkles className="w-4 h-4" /> {extracting ? 'Reading the sheet…' : 'Extract with AI'}
              </button>
            </div>
          )}

          {error && <div className="bg-[#E05757]/10 border border-[#E05757]/30 text-[#E05757] rounded-[6px] px-3 py-2 text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4 flex-shrink-0" /> {error}</div>}
          {provider && <div className="text-[11px] text-tm-text-3">Draft read by {provider === 'anthropic' ? 'Claude' : provider}. Check every value before applying.</div>}

          {/* Review — player stats */}
          {category === 'player_stats' && playerRows.length > 0 && (
            <div className="overflow-x-auto border border-tm-border rounded-[6px]">
              <table className="text-sm min-w-[720px]">
                <thead className="bg-tm-surface-hover"><tr className="text-left text-xs text-tm-text-3 uppercase">
                  <th className="px-2 py-2">Player</th>
                  {PLAYER_COLS.map((c) => <th key={c.key} className="px-2 py-2">{c.label}</th>)}
                  <th className="px-2 py-2"></th>
                </tr></thead>
                <tbody>
                  {playerRows.map((r, i) => (
                    <tr key={i} className="border-t border-tm-border/50">
                      <td className="px-2 py-1 min-w-[160px]">
                        <input value={r.name} onChange={(e) => setPlayerCell(i, 'name', e.target.value)} className={inputCls} />
                        {!r.player_id && <span className="text-[10px] text-warning">unlinked</span>}
                      </td>
                      {PLAYER_COLS.map((c) => (
                        <td key={c.key} className="px-1 py-1 w-16"><input type="number" min={0} value={r[c.key] ?? 0} onChange={(e) => setPlayerCell(i, c.key, e.target.value)} className={inputCls} /></td>
                      ))}
                      <td className="px-2 py-1"><button onClick={() => removeRow(i)} className="text-tm-text-3 hover:text-[#E05757]"><Trash2 className="w-4 h-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Review — club record */}
          {category === 'club_record' && clubRow && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {CLUB_COLS.map((c) => (
                <div key={c.key}>
                  <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">{c.label}</label>
                  <input type="number" min={0} value={clubRow[c.key] ?? 0} onChange={(e) => setClubRow({ ...clubRow, [c.key]: toInt(e.target.value) })} className={inputCls} />
                </div>
              ))}
              <div className="col-span-2 sm:col-span-4">
                <label className="block text-xs font-semibold text-tm-text-3 uppercase mb-1">Honours</label>
                <input value={clubRow.honours || ''} onChange={(e) => setClubRow({ ...clubRow, honours: e.target.value })} className={inputCls} />
              </div>
            </div>
          )}

          {hasReview && (
            done ? (
              <div className="flex items-center gap-2 text-sm text-success"><CheckCircle2 className="w-4 h-4" /> Applied. You can close this.</div>
            ) : (
              <div className="flex items-center gap-3">
                <button onClick={apply} disabled={applying} className="inline-flex items-center gap-2 rounded-[6px] bg-tm-secondary text-tm-on-secondary px-4 py-2 text-sm font-medium hover:opacity-90 disabled:opacity-50">
                  <CheckCircle2 className="w-4 h-4" /> {applying ? 'Applying…' : category === 'club_record' ? `Apply ${seasonLabel} record` : `Apply ${playerRows.length} record${playerRows.length === 1 ? '' : 's'}`}
                </button>
                <span className="text-xs text-tm-text-3">Edit any value above first — you&apos;re confirming it.</span>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
