'use client'

import { useState } from 'react'
import { X, Upload, Download, CheckCircle, AlertCircle, Loader2 } from 'lucide-react'
import { readTabularFile } from '@/lib/tabular-import'
import { normalizePosition, isValidEmail } from '@/lib/import-normalize'
import { SQUAD_DEFS } from '@/lib/squads'

interface ParsedRow {
  name: string
  position: string // normalized value, or raw if unrecognised
  rawPosition: string
  email: string
  phone: string
  jersey_number: string
  date_of_birth: string
  gender: string // 'male' | 'female' | ''
}

interface ResultRow { name: string; status: 'added' | 'emailed' | 'updated' | 'skipped' | 'failed'; detail?: string }

// Existing roster player (from /api/admin/players) used to detect updates.
export interface ExistingPlayer {
  user_id: string
  name: string
  email?: string
  position?: string
  phone?: string
  jersey_number?: string | number | null
  date_of_birth?: string
  gender?: string
  squad?: string
}

const normName = (n: string) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase()

// Fields an import is allowed to UPDATE on an existing player. Squad is
// intentionally excluded — moving a player between squads is a separate,
// approval-gated action, not a silent side effect of re-importing.
type DiffField = { key: 'position' | 'phone' | 'jersey_number' | 'date_of_birth' | 'gender'; label: string; from: string; to: string }

// Match a parsed row to an existing player: by real email first, then by name.
function matchExisting(r: ParsedRow, existing: ExistingPlayer[]): ExistingPlayer | null {
  const email = r.email.trim().toLowerCase()
  if (email && !email.endsWith('@roster.local')) {
    const byEmail = existing.find((e) => (e.email || '').trim().toLowerCase() === email)
    if (byEmail) return byEmail
  }
  const n = normName(r.name)
  return existing.find((e) => normName(e.name) === n) || null
}

// Which non-empty imported values differ from the existing player's.
function diffFields(r: ParsedRow, e: ExistingPlayer): DiffField[] {
  const out: DiffField[] = []
  const add = (key: DiffField['key'], label: string, imported: string, current: string) => {
    const imp = (imported || '').trim()
    if (imp && imp.toLowerCase() !== (current || '').trim().toLowerCase()) out.push({ key, label, from: current || '—', to: imp })
  }
  add('position', 'Position', r.position, e.position || '')
  add('phone', 'Phone', r.phone, e.phone || '')
  add('jersey_number', 'Jersey', r.jersey_number, e.jersey_number != null ? String(e.jersey_number) : '')
  add('date_of_birth', 'Date of birth', r.date_of_birth, e.date_of_birth || '')
  add('gender', 'Gender', r.gender, e.gender || '')
  return out
}

// Header label → stable key ("Date Of Birth" → "date_of_birth").
const norm = (h: string) => h.toLowerCase().trim().replace(/[\s\-.]+/g, '_').replace(/[^a-z0-9_]/g, '')
const nameSlug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 24) || 'player'
const placeholderEmail = (n: string) => `${nameSlug(n)}.${Date.now()}${Math.floor(Math.random() * 1000)}@roster.local`

function normGender(v: string): string {
  const s = (v || '').toLowerCase().trim()
  if (['m', 'male', 'man', 'boy'].includes(s)) return 'male'
  if (['f', 'female', 'woman', 'girl'].includes(s)) return 'female'
  return ''
}

function rowIssue(r: ParsedRow, all: ParsedRow[]): string | null {
  if (!r.name.trim()) return 'Name missing'
  if (!normalizePosition(r.rawPosition)) return r.rawPosition.trim() ? `Position "${r.rawPosition}" not recognised` : 'Position missing'
  const email = r.email.trim()
  if (email && !isValidEmail(email)) return 'Invalid email'
  if (email && all.filter((o) => o.email.trim().toLowerCase() === email.toLowerCase()).length > 1) return 'Duplicate email in file'
  return null
}

export default function ImportPlayersModal({ onClose, onImported, existingPlayers = [] }: { onClose: () => void; onImported: () => void; existingPlayers?: ExistingPlayer[] }) {
  const [squadKey, setSquadKey] = useState('')
  const [rows, setRows] = useState<ParsedRow[]>([])
  const [fileName, setFileName] = useState('')
  const [parseError, setParseError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<ResultRow[] | null>(null)

  const squad = SQUAD_DEFS.find((s) => `${s.ageGroup}:${s.gender}` === squadKey)

  const downloadTemplate = () => {
    const csv = 'Name,Position,Email,Phone,Jersey Number,Date of Birth,Gender\nJohn Doe,Fly Half,john@example.com,0700000000,10,1998-03-14,Male\n'
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'players-template.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const onFile = async (file: File) => {
    setParseError(null); setResults(null); setFileName(file.name)
    try {
      const raw = await readTabularFile(file)
      if (raw.length < 2) { setParseError('The file needs a header row and at least one player row.'); setRows([]); return }
      const header = raw[0].map((h) => norm(String(h || '')))
      const alias: Record<string, string[]> = {
        name: ['name', 'player_name', 'full_name', 'player', 'names'],
        position: ['position', 'pos', 'playing_position', 'role'],
        email: ['email', 'email_address', 'e_mail', 'mail'],
        phone: ['phone', 'phone_number', 'mobile', 'tel', 'contact'],
        jersey_number: ['jersey_number', 'jersey', 'number', 'no', 'shirt', 'shirt_number'],
        date_of_birth: ['date_of_birth', 'dob', 'birth_date', 'birthday', 'born'],
        gender: ['gender', 'sex'],
      }
      const idx: Record<string, number> = {}
      for (const k of Object.keys(alias)) idx[k] = header.findIndex((h) => alias[k].includes(h))
      if (idx.name < 0) { setParseError('Could not find a "Name" column. Add a Name column header and try again.'); setRows([]); return }

      const out: ParsedRow[] = []
      for (const row of raw.slice(1)) {
        const name = String(row[idx.name] || '').trim()
        if (!name) continue
        const rawPosition = idx.position >= 0 ? String(row[idx.position] || '').trim() : ''
        out.push({
          name,
          rawPosition,
          position: normalizePosition(rawPosition) || rawPosition,
          email: idx.email >= 0 ? String(row[idx.email] || '').trim().toLowerCase() : '',
          phone: idx.phone >= 0 ? String(row[idx.phone] || '').trim() : '',
          jersey_number: idx.jersey_number >= 0 ? String(row[idx.jersey_number] || '').trim() : '',
          date_of_birth: idx.date_of_birth >= 0 ? String(row[idx.date_of_birth] || '').trim() : '',
          gender: idx.gender >= 0 ? normGender(String(row[idx.gender] || '')) : '',
        })
      }
      if (out.length === 0) { setParseError('No player rows found under the header.'); setRows([]); return }
      setRows(out)
    } catch (e: any) {
      setParseError(e?.message || 'Could not read that file.')
      setRows([])
    }
  }

  const importable = rows.filter((r) => !rowIssue(r, rows))

  // Per-row plan: new player, update of an existing one (with the field diffs),
  // or an exact match with nothing to change.
  type Plan = { action: 'new' | 'update' | 'nochange'; match: ExistingPlayer | null; changes: DiffField[] }
  const planFor = (r: ParsedRow): Plan => {
    const match = matchExisting(r, existingPlayers)
    if (!match) return { action: 'new', match: null, changes: [] }
    const changes = diffFields(r, match)
    return { action: changes.length ? 'update' : 'nochange', match, changes }
  }

  const newCount = importable.filter((r) => planFor(r).action === 'new').length
  const updateCount = importable.filter((r) => planFor(r).action === 'update').length
  const nochangeCount = importable.filter((r) => planFor(r).action === 'nochange').length

  const runImport = async () => {
    if (!squad || importable.length === 0) return
    setImporting(true); setResults(null)
    setProgress({ done: 0, total: importable.length })
    const res: ResultRow[] = []
    for (let i = 0; i < importable.length; i++) {
      const p = importable[i]
      const plan = planFor(p)
      try {
        if (plan.action === 'nochange') {
          res.push({ name: p.name, status: 'skipped', detail: 'Already up to date' })
        } else if (plan.action === 'update' && plan.match) {
          // Update only the changed fields on the existing player; squad is left
          // as-is (moving squads is a separate approval-gated action).
          const payload: any = {}
          for (const c of plan.changes) payload[c.key] = c.key === 'jersey_number' ? p.jersey_number : (p as any)[c.key]
          const r = await fetch(`/api/players/${plan.match.user_id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const j = await r.json()
          if (!r.ok) res.push({ name: p.name, status: 'failed', detail: j.error || 'Update failed' })
          else res.push({ name: p.name, status: 'updated', detail: `Updated ${plan.changes.map((c) => c.label.toLowerCase()).join(', ')}` })
        } else {
          const hasEmail = !!p.email.trim()
          const r = await fetch('/api/players', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: p.name,
              email: p.email.trim() || placeholderEmail(p.name),
              position: p.position,
              phone: p.phone || undefined,
              jersey_number: p.jersey_number || undefined,
              date_of_birth: p.date_of_birth || undefined,
              gender: p.gender || undefined,
              squad_age_group: squad.ageGroup,
              squad_gender: squad.gender,
            }),
          })
          const j = await r.json()
          if (!r.ok) res.push({ name: p.name, status: 'failed', detail: j.error || 'Failed' })
          else if (hasEmail && j.data?.emailSent) res.push({ name: p.name, status: 'emailed' })
          else res.push({ name: p.name, status: 'added', detail: hasEmail ? (j.data?.emailError || 'Email not sent') : 'No email — placeholder created' })
        }
      } catch (e: any) {
        res.push({ name: p.name, status: 'failed', detail: e?.message || 'Network error' })
      }
      setProgress({ done: i + 1, total: importable.length })
    }
    setResults(res)
    setImporting(false)
    onImported()
  }

  const addedCount = results?.filter((r) => r.status === 'added' || r.status === 'emailed').length ?? 0
  const updatedCount = results?.filter((r) => r.status === 'updated').length ?? 0
  const failedCount = results?.filter((r) => r.status === 'failed').length ?? 0

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={onClose}>
      <div className="bg-tm-surface rounded-card border border-tm-border shadow-soft w-full max-w-2xl max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-tm-border">
          <h3 className="font-bold text-tm-text-1 text-lg">Import players</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg text-tm-text-3 hover:bg-tm-surface-hover hover:text-tm-text-1"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {!results && (
            <>
              {/* Target squad — required so every imported player lands in the right squad. */}
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-1">Add these players to <span className="text-[#E05757]">*</span></label>
                <select value={squadKey} onChange={(e) => setSquadKey(e.target.value)} className="tm-input w-full text-sm">
                  <option value="">Choose a squad…</option>
                  {SQUAD_DEFS.map((s) => (
                    <option key={s.name} value={`${s.ageGroup}:${s.gender}`}>{s.name}</option>
                  ))}
                </select>
                <p className="text-xs text-tm-text-3 mt-1">Everyone in the file will be added to this squad. You can move individuals later from the Squads page.</p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-[6px] border border-dashed cursor-pointer text-sm font-semibold transition-colors ${squadKey ? 'border-tm-secondary/50 text-tm-text-1 hover:bg-tm-secondary/10' : 'border-tm-border text-tm-text-3 cursor-not-allowed'}`}>
                  <Upload className="w-4 h-4" />
                  {fileName || 'Choose CSV or Excel file'}
                  <input type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" className="hidden" disabled={!squadKey}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f) }} />
                </label>
                <button onClick={downloadTemplate} className="inline-flex items-center gap-1.5 px-3 py-3 text-sm text-tm-secondary hover:underline whitespace-nowrap">
                  <Download className="w-4 h-4" /> Template
                </button>
              </div>

              {parseError && (
                <div className="bg-[#E05757]/10 border border-[#E05757]/30 text-[#E05757] rounded-[6px] px-3 py-2 text-sm">{parseError}</div>
              )}

              {rows.length > 0 && (
                <div>
                  <p className="text-sm text-tm-text-3 mb-2">
                    {importable.length} of {rows.length} row{rows.length === 1 ? '' : 's'} ready{rows.length - importable.length > 0 ? ` · ${rows.length - importable.length} need a fix` : ''}
                    {importable.length > 0 && <span> — <span className="text-success">{newCount} new</span>, <span className="text-tm-text-1">{updateCount} to update</span>, {nochangeCount} unchanged</span>}
                  </p>
                  <div className="border border-tm-border rounded-lg overflow-hidden max-h-64 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-tm-surface-hover sticky top-0">
                        <tr className="text-left text-tm-text-3 text-xs uppercase tracking-wider">
                          <th className="px-3 py-2">Name</th>
                          <th className="px-3 py-2">Position</th>
                          <th className="px-3 py-2">Email</th>
                          <th className="px-3 py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r, i) => {
                          const issue = rowIssue(r, rows)
                          const plan = issue ? null : planFor(r)
                          return (
                            <tr key={i} className="border-t border-tm-border">
                              <td className="px-3 py-2 text-tm-text-1">{r.name || '—'}</td>
                              <td className="px-3 py-2 text-tm-text-3 capitalize">{(normalizePosition(r.rawPosition) || r.rawPosition || '—').replace(/_/g, ' ')}</td>
                              <td className="px-3 py-2 text-tm-text-3">{r.email || <span className="italic text-tm-text-3">placeholder</span>}</td>
                              <td className="px-3 py-2">
                                {issue ? (
                                  <span className="inline-flex items-center gap-1 text-[#E05757] text-xs"><AlertCircle className="w-3.5 h-3.5" /> {issue}</span>
                                ) : plan!.action === 'new' ? (
                                  <span className="inline-flex items-center gap-1 text-success text-xs"><CheckCircle className="w-3.5 h-3.5" /> New</span>
                                ) : plan!.action === 'update' ? (
                                  <span className="inline-flex items-center gap-1 text-tm-secondary text-xs" title={plan!.changes.map((c) => `${c.label}: ${c.from} → ${c.to}`).join('\n')}>
                                    <AlertCircle className="w-3.5 h-3.5" /> Update ({plan!.changes.length} change{plan!.changes.length === 1 ? '' : 's'})
                                  </span>
                                ) : (
                                  <span className="text-tm-text-3 text-xs" title="This player already matches the file">No change</span>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {updateCount > 0 && (
                    <p className="text-xs text-tm-text-3 mt-2">Rows matching an existing player (by email, else name) will <strong className="text-tm-text-1">update</strong> that player — hover a row to see exactly what changes. Squad is never changed by import.</p>
                  )}
                </div>
              )}
            </>
          )}

          {results && (
            <div>
              <div className="flex items-center gap-2 mb-3">
                <CheckCircle className="w-5 h-5 text-success" />
                <p className="font-semibold text-tm-text-1">{addedCount} added{updatedCount > 0 ? ` · ${updatedCount} updated` : ''} · {squad?.name}{failedCount > 0 ? ` · ${failedCount} failed` : ''}</p>
              </div>
              <div className="border border-tm-border rounded-lg overflow-hidden max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <tbody>
                    {results.map((r, i) => (
                      <tr key={i} className="border-t border-tm-border first:border-t-0">
                        <td className="px-3 py-2 text-tm-text-1">{r.name}</td>
                        <td className="px-3 py-2 text-right">
                          {r.status === 'failed' ? (
                            <span className="text-[#E05757] text-xs">{r.detail}</span>
                          ) : r.status === 'emailed' ? (
                            <span className="text-success text-xs">Added · emailed</span>
                          ) : r.status === 'updated' ? (
                            <span className="text-tm-secondary text-xs">{r.detail}</span>
                          ) : r.status === 'skipped' ? (
                            <span className="text-tm-text-3 text-xs">No change</span>
                          ) : (
                            <span className="text-warning text-xs">Added · {r.detail}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="p-5 border-t border-tm-border flex items-center justify-between gap-3">
          {progress && importing ? (
            <span className="text-sm text-tm-text-3 inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Importing {progress.done}/{progress.total}…</span>
          ) : <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2 border border-tm-border rounded-[6px] text-sm font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">
              {results ? 'Done' : 'Cancel'}
            </button>
            {!results && (
              <button
                onClick={runImport}
                disabled={!squad || importable.length === 0 || importing}
                className="px-4 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] text-sm font-semibold hover:opacity-90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {importing ? 'Importing…' : updateCount > 0 ? `Import ${newCount} new · update ${updateCount}` : `Import ${importable.length || ''} player${importable.length === 1 ? '' : 's'}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
