import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getLegacyPlayerTotals } from '@/lib/legacyStats'
import {
  calculateRatings,
  getDefaultWeights,
  type PlayerStats,
  type PlayerRating,
} from '@/lib/playerRating'

export const dynamic = 'force-dynamic'

const STAFF_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach']

// Forwards are shirts 1–8; everything else is a back. Kept in sync with the
// POSITION_META table on the fixtures page (legacy slugs included).
const FORWARD_POSITIONS = new Set([
  'loosehead_prop', 'prop', 'hooker', 'tighthead_prop', 'lock',
  'blindside_flanker', 'openside_flanker', 'flanker', '8th_man',
])

function categoryFor(position: string | null | undefined): 'forwards' | 'backs' {
  return FORWARD_POSITIONS.has(position || '') ? 'forwards' : 'backs'
}

/**
 * Compute a 0–100 rating for each requested player, comparing them within their
 * position group (forwards vs backs) across the cohort that was passed in — the
 * squad available for the fixture. Real data only: match_stats + legacy
 * baselines + training attendance; nothing is invented. Missing metrics are
 * re-weighted and the player is flagged low-confidence (handled in the engine).
 *
 * GET /api/players/ratings?playerIds=a,b,c   (staff only)
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
    if (authError || !authUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('user_profiles').select('role').eq('user_id', authUser.id).single()
    if (!profile || !STAFF_ROLES.includes(profile.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    const raw = request.nextUrl.searchParams.get('playerIds')
    if (!raw) {
      return NextResponse.json({ error: 'playerIds parameter is required' }, { status: 400 })
    }
    const ids = Array.from(new Set(raw.split(',').map((s) => s.trim()).filter(Boolean)))
    if (ids.length === 0) {
      return NextResponse.json({ ratings: {} })
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }
    const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

    // Positions (for forwards/backs grouping).
    const { data: playerRows } = await admin
      .from('players').select('user_id, position').in('user_id', ids)
    const positionById = new Map<string, string>()
    for (const p of playerRows || []) positionById.set(p.user_id, p.position || '')

    // Live match stats (all-time), summed per player. caps = distinct matches.
    const { data: ms } = await admin
      .from('match_stats')
      .select('player_id, match_id, tackles_made, tackles_missed, ball_handling_errors, ball_carries, tries_scored, minutes_played')
      .in('player_id', ids)

    type Agg = {
      tackles_made: number; tackles_missed: number; ball_handling_errors: number
      carries: number; tries_scored: number; minutes_played: number; matches: Set<string>
    }
    const agg = new Map<string, Agg>()
    const emptyAgg = (): Agg => ({
      tackles_made: 0, tackles_missed: 0, ball_handling_errors: 0,
      carries: 0, tries_scored: 0, minutes_played: 0, matches: new Set(),
    })
    for (const id of ids) agg.set(id, emptyAgg())
    for (const r of ms || []) {
      const a = agg.get(r.player_id)
      if (!a) continue
      a.tackles_made += r.tackles_made || 0
      a.tackles_missed += r.tackles_missed || 0
      a.ball_handling_errors += r.ball_handling_errors || 0
      a.carries += r.ball_carries || 0
      a.tries_scored += r.tries_scored || 0
      a.minutes_played += r.minutes_played || 0
      if (r.match_id) a.matches.add(r.match_id)
    }

    // Training sessions in the last 4 weeks → "recent fitness" window.
    const fourWeeksAgo = new Date(Date.now() - 28 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const { data: recentSessions } = await admin
      .from('training_sessions').select('id').gte('session_date', fourWeeksAgo)
    const recentSessionIds = new Set((recentSessions || []).map((s: any) => s.id))

    // Attendance (all-time + recent window), per player.
    const { data: att } = await admin
      .from('training_attendance')
      .select('player_id, session_id, attendance_status')
      .in('player_id', ids)

    const attAll = new Map<string, { present: number; total: number }>()
    const attRecent = new Map<string, { present: number; total: number }>()
    for (const id of ids) {
      attAll.set(id, { present: 0, total: 0 })
      attRecent.set(id, { present: 0, total: 0 })
    }
    for (const r of att || []) {
      const present = String(r.attendance_status).toUpperCase() === 'P'
      const all = attAll.get(r.player_id)
      if (all) { all.total += 1; if (present) all.present += 1 }
      if (r.session_id && recentSessionIds.has(r.session_id)) {
        const rec = attRecent.get(r.player_id)
        if (rec) { rec.total += 1; if (present) rec.present += 1 }
      }
    }

    // Legacy baselines (pre-TeamMaster history) → fold into caps + attendance.
    const legacyMap = await getLegacyPlayerTotals(admin, { playerIds: ids })

    // Build PlayerStats for the engine.
    const statsList: PlayerStats[] = ids.map((id) => {
      const a = agg.get(id) || emptyAgg()
      const legacy = legacyMap[id] || {
        caps: 0, tries: 0, tackles_made: 0, minutes_played: 0, ball_carries: 0,
        yellow_cards: 0, red_cards: 0, points: 0, training_sessions: 0, training_present: 0,
      }
      const all = attAll.get(id) || { present: 0, total: 0 }
      const rec = attRecent.get(id) || { present: 0, total: 0 }

      const totalSessions = all.total + (legacy.training_sessions || 0)
      const totalPresent = all.present + (legacy.training_present || 0)
      const attendance_rate = totalSessions > 0
        ? Math.round((totalPresent / totalSessions) * 100)
        : null
      const recent_fitness = rec.total > 0
        ? Math.round((rec.present / rec.total) * 100)
        : null

      return {
        player_id: id,
        position: positionById.get(id) || '',
        category: categoryFor(positionById.get(id)),
        tackles_made: a.tackles_made + (legacy.tackles_made || 0),
        tackles_missed: a.tackles_missed, // legacy has no missed-tackle breakdown
        ball_handling_errors: a.ball_handling_errors,
        carries: a.carries + (legacy.ball_carries || 0),
        tries_scored: a.tries_scored + (legacy.tries || 0),
        minutes_played: a.minutes_played + (legacy.minutes_played || 0),
        attendance_rate,
        recent_fitness,
        caps: a.matches.size + (legacy.caps || 0),
      }
    })

    const ratingsMap = calculateRatings(statsList, getDefaultWeights())

    // Return keyed by player_id, with the raw per-player inputs so the UI can
    // show the full stat line in the comparison panel without a second call.
    const ratings: Record<string, PlayerRating & { stats: PlayerStats }> = {}
    for (const s of statsList) {
      const r = ratingsMap.get(s.player_id)
      if (r) ratings[s.player_id] = { ...r, stats: s }
    }

    return NextResponse.json({ ratings })
  } catch (e: any) {
    console.error('[players/ratings]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
