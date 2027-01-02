import { NextResponse } from 'next/server'
import { requireSecretariat } from '@/lib/secretariat'
import { effectiveSquad, squadName } from '@/lib/squads'
import { ageGroupFor, getCurrentSeasonYear } from '@/lib/ageGroups'

export const dynamic = 'force-dynamic'

// GET — the full membership roster (players + staff) with, for each player, a
// derived squad and a registration status the Secretariat tracks:
//   complete   verified ID/document on file and core profile fields present
//   pending    profile incomplete or a document still awaiting review
// Reuses user_profiles / players / player_documents — no new storage.
export async function GET() {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const { admin } = ctx

  const { data: profiles } = await admin!.from('user_profiles')
    .select('user_id, name, email, role, status, phone, created_at').order('name', { ascending: true })

  const { data: players } = await admin!.from('players')
    .select('user_id, squad_age_group, squad_gender, date_of_birth, gender, id_number, guardian_name')

  // Document status counts per player.
  let docsByPlayer: Record<string, { verified: number; pending: number; rejected: number }> = {}
  try {
    const { data: docs } = await admin!.from('player_documents').select('player_id, status')
    for (const d of docs || []) {
      const b = (docsByPlayer[d.player_id] ||= { verified: 0, pending: 0, rejected: 0 })
      if (d.status === 'verified') b.verified++
      else if (d.status === 'rejected') b.rejected++
      else b.pending++
    }
  } catch { /* migration 072 not run — leave empty */ }

  const { data: club } = await admin!.from('club_settings')
    .select('season_start_month, age_cutoff_month, age_cutoff_day')
    .order('updated_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  const seasonYear = getCurrentSeasonYear(club?.season_start_month)

  const playerById = new Map<string, any>((players || []).map((p: any) => [p.user_id, p]))

  const members = (profiles || []).map((p: any) => {
    const isPlayer = p.role === 'player'
    let squad: string | null = null
    let registration: 'complete' | 'pending' | 'n/a' = 'n/a'
    if (isPlayer) {
      const pl = playerById.get(p.user_id)
      const dob = pl?.date_of_birth || null
      const derived = ageGroupFor(dob, seasonYear, club?.age_cutoff_month ?? 1, club?.age_cutoff_day ?? 1)
      const gender = p.gender || pl?.gender || null
      const eff = effectiveSquad({ squadAgeGroup: pl?.squad_age_group, squadGender: pl?.squad_gender, derivedAgeGroup: derived, gender })
      squad = eff.ageGroup ? (squadName(eff.ageGroup as any, (eff.gender as any) ?? null) || String(eff.ageGroup)) : null
      const docs = docsByPlayer[p.user_id] || { verified: 0, pending: 0, rejected: 0 }
      const profileOk = !!dob && !!p.name
      const docsOk = docs.verified > 0 && docs.pending === 0
      registration = (profileOk && docsOk) ? 'complete' : 'pending'
    }
    return {
      user_id: p.user_id,
      name: p.name,
      email: p.email,
      role: p.role,
      status: p.status || 'active',
      phone: p.phone || null,
      squad,
      registration,
      docs: isPlayer ? (docsByPlayer[p.user_id] || { verified: 0, pending: 0, rejected: 0 }) : null,
      joined: p.created_at,
    }
  })

  const summary = {
    total: members.length,
    players: members.filter((m) => m.role === 'player').length,
    staff: members.filter((m) => m.role !== 'player').length,
    pendingRegistration: members.filter((m) => m.registration === 'pending').length,
  }

  return NextResponse.json({ members, summary })
}
