import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getLiveSeasonYear, seasonBoundaryError, normalizeName } from '@/lib/legacyGuards'

export const dynamic = 'force-dynamic'

const EDITOR_ROLES = ['admin', 'data_admin']
const TOURNAMENTS = ['uganda_cup', 'league', 'sevens', 'friendly']
const RESULTS = ['win', 'loss', 'draw']

async function authEditor() {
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

const isMissingSourceCol = (e: any) =>
  e && (e.code === '42703' || e.code === 'PGRST204' || /column .*source.* does not exist|season_year/i.test(e.message || ''))

// GET — list past (legacy) fixtures, newest first.
export async function GET() {
  const a = await authEditor()
  if ('error' in a) return a.error
  try {
    const { data, error } = await a.admin
      .from('matches')
      .select('id, match_date, opponent, tournament_type, venue, result, score_our_team, score_opponent, season_year, notes')
      .eq('source', 'legacy')
      .order('match_date', { ascending: false })
    if (error) {
      if (isMissingSourceCol(error)) return NextResponse.json({ rows: [], migrationRequired: true })
      throw error
    }
    return NextResponse.json({ rows: data || [] })
  } catch (e: any) {
    console.error('[legacy/matches GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — create a past fixture as a legacy-tagged match. These flow into the
// club's all-time record / fixtures history via the normal aggregations.
export async function POST(request: NextRequest) {
  const a = await authEditor()
  if ('error' in a) return a.error
  try {
    const body = await request.json()
    const match_date = String(body.match_date || '').trim()
    const opponent = String(body.opponent || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(match_date)) return NextResponse.json({ error: 'A valid match date is required' }, { status: 400 })
    if (!opponent) return NextResponse.json({ error: 'Opponent is required' }, { status: 400 })
    const tournament_type = TOURNAMENTS.includes(body.tournament_type) ? body.tournament_type : 'friendly'
    const result = RESULTS.includes(body.result) ? body.result : null
    const season_year = Number.isFinite(parseInt(body.season_year, 10)) ? parseInt(body.season_year, 10) : null

    // Boundary: a past fixture must belong to a season before the live one, and
    // its date must fall before today (never a future/live-season match).
    const liveSeason = await getLiveSeasonYear(a.admin)
    if (season_year == null) return NextResponse.json({ error: 'A valid season is required' }, { status: 400 })
    const boundaryErr = seasonBoundaryError(season_year, liveSeason)
    if (boundaryErr) return NextResponse.json({ error: boundaryErr }, { status: 400 })
    if (new Date(match_date) > new Date()) {
      return NextResponse.json({ error: 'A past fixture cannot have a future date.' }, { status: 400 })
    }

    // One-method-per-season: block if this season already has a club-record baseline.
    try {
      const { count } = await a.admin
        .from('legacy_club_season_stats').select('id', { count: 'exact', head: true })
        .eq('season_year', season_year)
      if ((count || 0) > 0) {
        return NextResponse.json({
          error: `This season already has a Club record baseline entered. Enter past fixtures OR the baseline for a season, not both — delete the baseline first if you want detailed fixtures.`,
          code: 'method_conflict',
        }, { status: 409 })
      }
    } catch { /* legacy_club_season_stats may be absent pre-070; skip */ }

    // Duplicate detection: same date + opponent already entered. The client can
    // re-send with allowDuplicate:true after confirming (e.g. a genuine double-header).
    if (!body.allowDuplicate) {
      const { data: sameDay } = await a.admin
        .from('matches').select('id, opponent')
        .eq('source', 'legacy').eq('match_date', match_date)
      const dup = (sameDay || []).find((m: any) => normalizeName(m.opponent) === normalizeName(opponent))
      if (dup) {
        return NextResponse.json({
          error: `A past fixture vs ${opponent} on ${match_date} is already entered.`,
          code: 'duplicate',
        }, { status: 409 })
      }
    }

    const payload: any = {
      match_date, opponent, tournament_type,
      venue: body.venue ? String(body.venue).trim() : null,
      result,
      score_our_team: Math.max(0, Math.floor(Number(body.score_our_team) || 0)),
      score_opponent: Math.max(0, Math.floor(Number(body.score_opponent) || 0)),
      notes: body.notes ? String(body.notes) : null,
      source: 'legacy',
      season_year,
      created_by: a.authUser.id,
    }

    let res = await a.admin.from('matches').insert(payload).select('id').single()
    if (res.error && isMissingSourceCol(res.error)) {
      return NextResponse.json({ error: 'Run migration 070_legacy_data.sql first (adds source/season_year to matches).' }, { status: 400 })
    }
    if (res.error) throw res.error
    return NextResponse.json({ row: res.data }, { status: 201 })
  } catch (e: any) {
    console.error('[legacy/matches POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE — remove a legacy fixture (?id=). Guarded to source='legacy' so a live
// match can never be deleted through this endpoint.
export async function DELETE(request: NextRequest) {
  const a = await authEditor()
  if ('error' in a) return a.error
  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { error } = await a.admin.from('matches').delete().eq('id', id).eq('source', 'legacy')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
