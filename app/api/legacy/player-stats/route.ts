import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { isMissingLegacyTables } from '@/lib/legacyStats'
import { getLiveSeasonYear, seasonBoundaryError, normalizeName } from '@/lib/legacyGuards'

export const dynamic = 'force-dynamic'

const EDITOR_ROLES = ['admin', 'data_admin']

const NUMERIC_FIELDS = [
  'caps', 'tries', 'tackles_made', 'minutes_played', 'ball_carries',
  'yellow_cards', 'red_cards', 'points', 'training_sessions', 'training_present',
] as const

async function authEditor(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !EDITOR_ROLES.includes(profile.role)) {
    return { error: NextResponse.json({ error: 'Unauthorized: admin access required' }, { status: 403 }) }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return { authUser, admin }
}

// GET — list legacy player season baselines, optionally filtered by season.
export async function GET(request: NextRequest) {
  const a = await authEditor(request)
  if ('error' in a) return a.error
  const seasonParam = request.nextUrl.searchParams.get('season')
  try {
    let q = a.admin.from('legacy_player_season_stats').select('*').order('season_year', { ascending: false }).order('player_name', { ascending: true })
    if (seasonParam) q = q.eq('season_year', parseInt(seasonParam, 10))
    const { data, error } = await q
    if (error) {
      if (isMissingLegacyTables(error)) return NextResponse.json({ rows: [], migrationRequired: true })
      throw error
    }
    return NextResponse.json({ rows: data || [] })
  } catch (e: any) {
    console.error('[legacy/player-stats GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — create or update one baseline row. Keyed by id when editing, else by
// (player_id, season_year) so re-entering a player's season updates in place.
export async function POST(request: NextRequest) {
  const a = await authEditor(request)
  if ('error' in a) return a.error
  try {
    const body = await request.json()
    const player_name = String(body.player_name || '').trim()
    const season_year = parseInt(body.season_year, 10)
    if (!player_name) return NextResponse.json({ error: 'Player name is required' }, { status: 400 })
    if (!Number.isFinite(season_year)) return NextResponse.json({ error: 'A valid season is required' }, { status: 400 })

    // Boundary: legacy is only for past seasons (editing an existing row by id is exempt).
    if (!body.id) {
      const liveSeason = await getLiveSeasonYear(a.admin)
      const boundaryErr = seasonBoundaryError(season_year, liveSeason)
      if (boundaryErr) return NextResponse.json({ error: boundaryErr }, { status: 400 })
    }

    const row: any = {
      player_id: body.player_id || null,
      player_name,
      season_year,
      notes: body.notes ? String(body.notes) : null,
      source_document_id: body.source_document_id || null,
      updated_at: new Date().toISOString(),
    }
    for (const f of NUMERIC_FIELDS) row[f] = Math.max(0, Math.floor(Number(body[f]) || 0))
    if (row.training_present > row.training_sessions) {
      return NextResponse.json({ error: 'Sessions present cannot exceed total sessions' }, { status: 400 })
    }

    // Find an existing row to update so re-entry never piles up duplicates:
    //  - explicit id (editing)
    //  - linked player: the unique (player_id, season)
    //  - name-only: an existing unlinked row with the same normalised name + season
    let existingId: string | null = body.id || null
    if (!existingId && row.player_id) {
      const { data: found } = await a.admin
        .from('legacy_player_season_stats')
        .select('id')
        .eq('player_id', row.player_id)
        .eq('season_year', season_year)
        .maybeSingle()
      existingId = found?.id || null
    }
    if (!existingId && !row.player_id) {
      const { data: sameSeason } = await a.admin
        .from('legacy_player_season_stats')
        .select('id, player_name, player_id')
        .eq('season_year', season_year)
        .is('player_id', null)
      const match = (sameSeason || []).find((r: any) => normalizeName(r.player_name) === normalizeName(player_name))
      existingId = match?.id || null
    }

    if (existingId) {
      const { data, error } = await a.admin.from('legacy_player_season_stats').update(row).eq('id', existingId).select().single()
      if (error) throw error
      return NextResponse.json({ row: data })
    }
    row.created_by = a.authUser.id
    const { data, error } = await a.admin.from('legacy_player_season_stats').insert(row).select().single()
    if (error) {
      if (isMissingLegacyTables(error)) return NextResponse.json({ error: 'Run migration 070_legacy_data.sql first.' }, { status: 400 })
      throw error
    }
    return NextResponse.json({ row: data }, { status: 201 })
  } catch (e: any) {
    console.error('[legacy/player-stats POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
