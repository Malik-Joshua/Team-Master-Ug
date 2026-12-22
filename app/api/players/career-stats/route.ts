import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getCurrentSeasonStart } from '@/lib/season'
import { getLegacyPlayerTotals } from '@/lib/legacyStats'

export const dynamic = 'force-dynamic'

const STAFF_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach']

/**
 * A player's stats split into CAREER (live all-time + legacy baselines) and
 * THIS SEASON (live current-season only). Legacy is pre-TeamMaster history, so
 * it counts toward career but never toward the current season.
 *
 * Defaults to the caller's own stats; staff may pass ?playerId= to view another
 * player's. Returns zeros/handles gracefully when legacy tables are absent.
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error } = await supabase.auth.getUser()
    if (error || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
    const requested = request.nextUrl.searchParams.get('playerId')
    // Only staff may view someone else's; everyone else is scoped to themselves.
    const playerId = requested && profile && STAFF_ROLES.includes(profile.role) ? requested : authUser.id

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

    const { data: club } = await admin
      .from('club_settings').select('season_start_month')
      .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    const seasonStart = getCurrentSeasonStart(club?.season_start_month)

    // Which matches / sessions fall in the current season (neither match_stats
    // nor training_attendance stores a date itself — join via id).
    const [{ data: seasonMatches }, { data: seasonSessions }] = await Promise.all([
      admin.from('matches').select('id').gte('match_date', seasonStart),
      admin.from('training_sessions').select('id').gte('session_date', seasonStart),
    ])
    const seasonMatchIds = new Set((seasonMatches || []).map((m: any) => m.id))
    const seasonSessionIds = new Set((seasonSessions || []).map((s: any) => s.id))

    // Live match stats (all-time) for this player.
    const { data: ms } = await admin
      .from('match_stats')
      .select('match_id, tries_scored, tackles_made, minutes_played')
      .eq('player_id', playerId)

    const allMatchIds = new Set<string>()
    const seasonMatchIdsForPlayer = new Set<string>()
    let triesAll = 0, tacklesAll = 0, minutesAll = 0
    let triesSeason = 0, tacklesSeason = 0, minutesSeason = 0
    for (const r of ms || []) {
      if (r.match_id) allMatchIds.add(r.match_id)
      triesAll += r.tries_scored || 0
      tacklesAll += r.tackles_made || 0
      minutesAll += r.minutes_played || 0
      if (r.match_id && seasonMatchIds.has(r.match_id)) {
        seasonMatchIdsForPlayer.add(r.match_id)
        triesSeason += r.tries_scored || 0
        tacklesSeason += r.tackles_made || 0
        minutesSeason += r.minutes_played || 0
      }
    }

    // Live training attendance (all-time + season).
    const { data: att } = await admin
      .from('training_attendance')
      .select('session_id, attendance_status')
      .eq('player_id', playerId)

    let sessionsAll = 0, presentAll = 0, sessionsSeason = 0, presentSeason = 0
    for (const r of att || []) {
      const present = String(r.attendance_status).toUpperCase() === 'P'
      sessionsAll += 1
      if (present) presentAll += 1
      if (r.session_id && seasonSessionIds.has(r.session_id)) {
        sessionsSeason += 1
        if (present) presentSeason += 1
      }
    }

    // Legacy baselines (all seasons) → career only.
    const legacyMap = await getLegacyPlayerTotals(admin, { playerIds: [playerId] })
    const legacy = legacyMap[playerId] || {
      caps: 0, tries: 0, tackles_made: 0, minutes_played: 0, ball_carries: 0,
      yellow_cards: 0, red_cards: 0, points: 0, training_sessions: 0, training_present: 0,
    }

    const career = {
      games: allMatchIds.size + legacy.caps,
      tries: triesAll + legacy.tries,
      tackles: tacklesAll + legacy.tackles_made,
      minutes: minutesAll + legacy.minutes_played,
      sessions: sessionsAll + legacy.training_sessions,
      present: presentAll + legacy.training_present,
    }
    const season = {
      games: seasonMatchIdsForPlayer.size,
      tries: triesSeason,
      tackles: tacklesSeason,
      minutes: minutesSeason,
      sessions: sessionsSeason,
      present: presentSeason,
    }
    const hasLegacy = legacy.caps + legacy.tries + legacy.tackles_made + legacy.training_sessions > 0

    return NextResponse.json({ career, season, legacy, hasLegacy })
  } catch (e: any) {
    console.error('[players/career-stats]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
