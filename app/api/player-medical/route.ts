import { NextRequest, NextResponse } from 'next/server'
import {
  authMedicalUser, canViewFullMedical, canViewSafetyFlags, canEditMedical,
  SAFETY_FIELDS, isMissingMedicalTables,
} from '@/lib/medical'

export const dynamic = 'force-dynamic'

// Editable medical fields (player + physio). player_id/updated_by/timestamps
// are set server-side, never from the body.
const EDITABLE = [
  'blood_group', 'allergies', 'chronic_conditions', 'current_medications',
  'dietary_notes', 'gp_name', 'gp_phone', 'medical_aid_provider', 'medical_aid_number', 'notes',
] as const

// GET /api/player-medical?playerId=... — returns the medical record the caller
// is allowed to see. Full for player(own)/physio/admin/data_admin; coaches get
// only the safety flags (allergies + chronic conditions).
export async function GET(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  const playerId = request.nextUrl.searchParams.get('playerId') || a.authUser.id

  const full = canViewFullMedical(a, playerId)
  const safety = canViewSafetyFlags(a)
  if (!full && !safety) {
    return NextResponse.json({ error: 'You do not have access to this medical information' }, { status: 403 })
  }
  try {
    const { data, error } = await a.admin
      .from('player_medical').select('*').eq('player_id', playerId).maybeSingle()
    if (error) {
      if (isMissingMedicalTables(error)) {
        return NextResponse.json({
          medical: null, migrationRequired: true,
          canEdit: canEditMedical(a, playerId), canViewFull: full, safetyOnly: !full && safety,
        })
      }
      throw error
    }

    let medical = data || null
    // Coaches (safety-only) see a trimmed record.
    if (medical && !full && safety) {
      const trimmed: any = { player_id: medical.player_id }
      for (const f of SAFETY_FIELDS) trimmed[f] = medical[f] ?? null
      medical = trimmed
    }
    return NextResponse.json({
      medical,
      canEdit: canEditMedical(a, playerId),
      canViewFull: full,
      safetyOnly: !full && safety,
    })
  } catch (e: any) {
    console.error('[player-medical GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// PUT /api/player-medical — upsert a player's medical record. Player (own) +
// physio only. Body carries any of the EDITABLE fields + player_id.
export async function PUT(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  try {
    const body = await request.json()
    const playerId = String(body.player_id || '').trim() || a.authUser.id
    if (!canEditMedical(a, playerId)) {
      return NextResponse.json({ error: 'You cannot edit this medical information' }, { status: 403 })
    }

    const row: any = { player_id: playerId, updated_by: a.authUser.id, updated_at: new Date().toISOString() }
    for (const f of EDITABLE) {
      if (body[f] !== undefined) row[f] = body[f] === '' ? null : body[f]
    }

    const { data, error } = await a.admin
      .from('player_medical')
      .upsert(row, { onConflict: 'player_id' })
      .select()
      .single()
    if (error) {
      if (isMissingMedicalTables(error)) {
        return NextResponse.json({ error: 'Medical records are not set up yet. Run migration 074_medical_consent.sql.', migrationRequired: true }, { status: 400 })
      }
      throw error
    }
    return NextResponse.json({ medical: data })
  } catch (e: any) {
    console.error('[player-medical PUT]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
