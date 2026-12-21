import { squadName } from '@/lib/squads'

export type RecordType = 'training' | 'gym' | 'match'
export const AGE_GROUPS = ['U13', 'U15', 'U17', 'U19', 'Senior']

export interface RecordSquad { ageGroup: string; gender: string; name: string | null }

// True when the junction table isn't there yet (migration 069 not run).
export const isMissingRecordSquads = (e: any) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|could not find the table/i.test(e.message || ''))

// Parse "ageGroup:gender" keys into validated {age_group, gender} rows.
export function parseSquadKeys(keys: unknown): { age_group: string; gender: string }[] {
  if (!Array.isArray(keys)) return []
  const out: { age_group: string; gender: string }[] = []
  const seen = new Set<string>()
  for (const k of keys) {
    if (typeof k !== 'string') continue
    const [ag, g] = k.split(':')
    if (!AGE_GROUPS.includes(ag) || (g !== 'male' && g !== 'female')) continue
    const key = `${ag}:${g}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ age_group: ag, gender: g })
  }
  return out
}

// Replace a record's squad tags with the given set. Empty clears them.
export async function setRecordSquads(admin: any, recordType: RecordType, recordId: string, keys: unknown) {
  const rows = parseSquadKeys(keys)
  // Clear existing, then insert the new set (simple + correct for small sets).
  const { error: delErr } = await admin.from('record_squads').delete().eq('record_type', recordType).eq('record_id', recordId)
  if (delErr && !isMissingRecordSquads(delErr)) throw delErr
  if (delErr && isMissingRecordSquads(delErr)) return { migrationRequired: true }
  if (rows.length === 0) return { ok: true }
  const { error: insErr } = await admin.from('record_squads').insert(rows.map((r) => ({ record_type: recordType, record_id: recordId, ...r })))
  if (insErr && isMissingRecordSquads(insErr)) return { migrationRequired: true }
  if (insErr) throw insErr
  return { ok: true }
}

// Map each record id → its squads (named). Records with no tags are absent.
export async function getSquadsForRecords(admin: any, recordType: RecordType, recordIds: string[]): Promise<Record<string, RecordSquad[]>> {
  const out: Record<string, RecordSquad[]> = {}
  if (!recordIds.length) return out
  const { data, error } = await admin
    .from('record_squads')
    .select('record_id, age_group, gender')
    .eq('record_type', recordType)
    .in('record_id', recordIds)
  if (error) {
    if (isMissingRecordSquads(error)) return out
    throw error
  }
  for (const r of data || []) {
    ;(out[r.record_id] ||= []).push({ ageGroup: r.age_group, gender: r.gender, name: squadName(r.age_group, r.gender) })
  }
  return out
}
