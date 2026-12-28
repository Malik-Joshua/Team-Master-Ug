import { NextRequest, NextResponse } from 'next/server'
import { authLegacyRead } from '@/lib/legacyAuth'
import { getCoachSquadKeys, getPlayersInSquads } from '@/lib/squadCoaches'
import { getSeasonWindow } from '@/lib/season'
import { isMissingSeasonTables } from '@/lib/seasonRollover'

export const dynamic = 'force-dynamic'

/**
 * Read-only "completed TeamMaster season" history for one season: the rollover
 * snapshots (club record + per-player totals) plus the real fixtures played
 * that season. This is distinct from the manually-entered legacy_* data — it's
 * a season the club actually played inside TeamMaster, frozen at rollover.
 *
 * Coaches are scoped to their squad's players for the per-player snapshots;
 * the club record + fixtures are club-wide for every viewer (as with legacy).
 */
export async function GET(request: NextRequest) {
  const a = await authLegacyRead()
  if ('error' in a) return a.error
  const seasonParam = request.nextUrl.searchParams.get('season')
  const season = parseInt(seasonParam || '', 10)
  if (!Number.isFinite(season)) return NextResponse.json({ error: 'A valid season is required' }, { status: 400 })

  try {
    // Coach scoping for the per-player snapshots.
    let scopedPlayerIds: string[] | null = null
    if (a.role === 'coach' || a.role === 'asst_coach') {
      const keys = await getCoachSquadKeys(a.admin, a.authUser.id)
      scopedPlayerIds = keys && keys.size > 0 ? await getPlayersInSquads(a.admin, Array.from(keys)) : []
    }

    // Club snapshot + player snapshots (may not exist before migration 075).
    const { data: clubSnapshot, error: cErr } = await a.admin
      .from('season_club_snapshots').select('*').eq('season_year', season).maybeSingle()
    if (cErr && isMissingSeasonTables(cErr)) {
      return NextResponse.json({ clubSnapshot: null, playerSnapshots: [], fixtures: [], migrationRequired: true })
    }

    let playerSnapshots: any[] = []
    if (scopedPlayerIds === null || scopedPlayerIds.length > 0) {
      let pq = a.admin.from('season_player_snapshots').select('*').eq('season_year', season).order('games', { ascending: false })
      if (scopedPlayerIds !== null) pq = pq.in('player_id', scopedPlayerIds)
      const { data: ps } = await pq
      playerSnapshots = ps || []
    }

    // Real fixtures played that season (exclude manually-entered legacy matches,
    // which already appear under the Past fixtures tab).
    const { data: club } = await a.admin
      .from('club_settings').select('season_start_month')
      .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    const win = getSeasonWindow(club?.season_start_month || null, season)
    const { data: matches } = await a.admin
      .from('matches')
      .select('id, match_date, opponent, result, score_our_team, score_opponent, tournament_type, venue, source')
      .gte('match_date', win.start).lt('match_date', win.end)
      .order('match_date', { ascending: false })
    const fixtures = (matches || []).filter((m: any) => m.source !== 'legacy')

    return NextResponse.json({ clubSnapshot: clubSnapshot || null, playerSnapshots, fixtures })
  } catch (e: any) {
    console.error('[legacy/season-history GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
