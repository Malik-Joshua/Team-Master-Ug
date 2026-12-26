import { NextRequest, NextResponse } from 'next/server'
import {
  authMedicalUser, isOwn, isMinor, CONSENT_TYPES, ConsentType, CONSENT_VERSION,
  isMissingMedicalTables,
} from '@/lib/medical'

export const dynamic = 'force-dynamic'

const VIEW_ROLES = ['admin', 'data_admin', 'physio']
const RECORD_ROLES = ['admin', 'data_admin'] // plus the player (own)

function canView(role: string, own: boolean) { return own || VIEW_ROLES.includes(role) }
function canRecord(role: string, own: boolean) { return own || RECORD_ROLES.includes(role) }

// GET /api/player-consents?playerId=... — every consent type for the player
// (missing ones reported as pending), whether they're a minor, and who should
// consent (guardian for minors).
export async function GET(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  const playerId = request.nextUrl.searchParams.get('playerId') || a.authUser.id
  const own = isOwn(a, playerId)
  if (!canView(a.role, own)) {
    return NextResponse.json({ error: 'You do not have access to these consents' }, { status: 403 })
  }
  try {
    const { data: profile } = await a.admin
      .from('user_profiles').select('name, birth_date, guardian_name').eq('user_id', playerId).maybeSingle()
    const minor = isMinor(profile?.birth_date)

    const { data, error } = await a.admin
      .from('player_consents').select('*').eq('player_id', playerId)
    if (error) {
      if (isMissingMedicalTables(error)) {
        return NextResponse.json({
          consents: CONSENT_TYPES.map((t) => ({ consent_type: t, status: 'pending' })),
          isMinor: minor, guardianName: profile?.guardian_name || null, playerName: profile?.name || null,
          canRecord: canRecord(a.role, own), version: CONSENT_VERSION, migrationRequired: true,
        })
      }
      throw error
    }
    const byType: Record<string, any> = {}
    ;(data || []).forEach((c: any) => { byType[c.consent_type] = c })
    const consents = CONSENT_TYPES.map((t) => byType[t] || { consent_type: t, status: 'pending' })

    return NextResponse.json({
      consents,
      isMinor: minor,
      guardianName: profile?.guardian_name || null,
      playerName: profile?.name || null,
      canRecord: canRecord(a.role, own),
      version: CONSENT_VERSION,
    })
  } catch (e: any) {
    console.error('[player-consents GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST /api/player-consents — record (grant/decline) a consent. Player (own) +
// admin/data_admin. Body: { player_id?, consent_type, status, accepted_as?,
// accepted_by_name?, document_id? }.
export async function POST(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  try {
    const body = await request.json()
    const playerId = String(body.player_id || '').trim() || a.authUser.id
    const own = isOwn(a, playerId)
    if (!canRecord(a.role, own)) {
      return NextResponse.json({ error: 'You cannot record consents for this player' }, { status: 403 })
    }
    const consentType = String(body.consent_type || '') as ConsentType
    if (!CONSENT_TYPES.includes(consentType)) {
      return NextResponse.json({ error: 'Invalid consent type' }, { status: 400 })
    }
    const status = body.status === 'granted' ? 'granted' : body.status === 'declined' ? 'declined' : null
    if (!status) return NextResponse.json({ error: 'status must be granted or declined' }, { status: 400 })

    const { data: profile } = await a.admin
      .from('user_profiles').select('name, birth_date, guardian_name').eq('user_id', playerId).maybeSingle()
    const minor = isMinor(profile?.birth_date)

    // Who is consenting: a minor is consented by a guardian; an adult for self.
    let acceptedAs: 'self' | 'guardian' = minor ? 'guardian' : 'self'
    if (body.accepted_as === 'self' || body.accepted_as === 'guardian') acceptedAs = body.accepted_as
    const acceptedByName = (typeof body.accepted_by_name === 'string' && body.accepted_by_name.trim())
      ? body.accepted_by_name.trim()
      : (acceptedAs === 'guardian' ? (profile?.guardian_name || 'Guardian') : (profile?.name || 'Player'))

    const row: any = {
      player_id: playerId,
      consent_type: consentType,
      status,
      accepted_as: acceptedAs,
      accepted_by: a.authUser.id,
      accepted_by_name: acceptedByName,
      accepted_at: new Date().toISOString(),
      version: CONSENT_VERSION,
      updated_at: new Date().toISOString(),
    }
    if (typeof body.document_id === 'string' && body.document_id) row.document_id = body.document_id

    const { data, error } = await a.admin
      .from('player_consents')
      .upsert(row, { onConflict: 'player_id,consent_type' })
      .select()
      .single()
    if (error) {
      if (isMissingMedicalTables(error)) {
        return NextResponse.json({ error: 'Consents are not set up yet. Run migration 074_medical_consent.sql.', migrationRequired: true }, { status: 400 })
      }
      throw error
    }
    return NextResponse.json({ consent: data })
  } catch (e: any) {
    console.error('[player-consents POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE /api/player-consents?id=... — remove a recorded consent (resets it to
// not-yet-given). Player (own) + admin/data_admin.
export async function DELETE(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  try {
    const { data: row, error: findErr } = await a.admin
      .from('player_consents').select('player_id').eq('id', id).maybeSingle()
    if (findErr) {
      if (isMissingMedicalTables(findErr)) return NextResponse.json({ error: 'Consents are not set up yet.', migrationRequired: true }, { status: 400 })
      throw findErr
    }
    if (!row) return NextResponse.json({ error: 'Consent not found' }, { status: 404 })
    if (!canRecord(a.role, isOwn(a, row.player_id))) {
      return NextResponse.json({ error: 'You cannot remove this consent' }, { status: 403 })
    }
    const { error } = await a.admin.from('player_consents').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[player-consents DELETE]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
