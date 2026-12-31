import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getLegacyPlayerTotals } from '@/lib/legacyStats'
import { getLatestFitnessScores } from '@/lib/fitnessTests'
import { getActiveSeasonYear, getSeasonWindow, seasonYearOfDate } from '@/lib/season'
import {
  calculateRatings,
  getDefaultWeights,
  getFormWeights,
  shrinkRating,
  type PlayerStats,
  type PlayerRating,
} from '@/lib/playerRating'

export const dynamic = 'force-dynamic'

const STAFF_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach']

const FORWARD_POSITIONS = new Set([
  'loosehead_prop', 'prop', 'hooker', 'tighthead_prop', 'lock',
  'blindside_flanker', 'openside_flanker', 'flanker', '8th_man',
])

function categoryFor(position: string | null | undefined): 'forwards' | 'backs' {
  return FORWARD_POSITIONS.has(position || '') ? 'forwards' : 'backs'
}

type Agg = {
  tackles_made: number; tackles_missed: number; ball_handling_errors: number
  carries: number; tries_scored: number; minutes_played: number; matches: Set<string>
}
const emptyAgg = (): Agg => ({
  tackles_made: 0, tackles_missed: 0, ball_handling_errors: 0,
  carries: 0, tries_scored: 0, minutes_played: 0, matches: new Set(),
})

/**
 * Per-player rating, computed two ways:
 *  - Career rating: all-time match_stats + legacy baselines + attendance,
 *    including caps. Shown on the player profile.
 *  - Season "Form" rating (the card's overall_rating): this season's matches +
 *    attendance only, caps EXCLUDED, with fitness from the latest physio test
 *    (decayed) and a fallback to recent training attendance. Early in a season
 *    it is anchored to the player's career rating and the season data takes
 *    over as minutes accrue (shrinkage), so week 1 is stable and players must
 *    rebuild their form each season.
 *
 * GET /api/players/ratings?playerIds=a,b,c[&season=YYYY]   (staff only)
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

    // Which season is "Form" about? Default to the club's active season.
    const { data: club } = await admin
      .from('club_settings').select('season_start_month, current_season_year').limit(1).maybeSingle()
    const seasonStartMonth = club?.season_start_month || null
    const seasonParam = request.nextUrl.searchParams.get('season')
    const seasonYear = seasonParam && /^\d{4}$/.test(seasonParam)
      ? Number(seasonParam)
      : getActiveSeasonYear(club?.current_season_year, seasonStartMonth)
    const win = getSeasonWindow(seasonStartMonth, seasonYear)

    // Positions (forwards/backs grouping).
    const { data: playerRows } = await admin
      .from('players').select('user_id, position').in('user_id', ids)
    const positionById = new Map<string, string>()
    for (const p of playerRows || []) positionById.set(p.user_id, p.position || '')

    // Live match stats (all-time), plus the match dates so we can bucket by season.
    const { data: ms } = await admin
      .from('match_stats')
      .select('player_id, match_id, tackles_made, tackles_missed, ball_handling_errors, ball_carries, tries_scored, minutes_played')
      .in('player_id', ids)

    const matchIds = Array.from(new Set((ms || []).map((r: any) => r.match_id).filter(Boolean)))
    const matchSeason = new Map<string, number>()
    if (matchIds.length) {
      const { data: matchRows } = await admin
        .from('matches').select('id, match_date').in('id', matchIds)
      for (const m of matchRows || []) {
        if (m.match_date) matchSeason.set(m.id, seasonYearOfDate(seasonStartMonth, m.match_date))
      }
    }

    const careerAgg = new Map<string, Agg>()
    const seasonAgg = new Map<string, Agg>()
    for (const id of ids) { careerAgg.set(id, emptyAgg()); seasonAgg.set(id, emptyAgg()) }
    const addTo = (a: Agg, r: any) => {
      a.tackles_made += r.tackles_made || 0
      a.tackles_missed += r.tackles_missed || 0
      a.ball_handling_errors += r.ball_handling_errors || 0
      a.carries += r.ball_carries || 0
      a.tries_scored += r.tries_scored || 0
      a.minutes_played += r.minutes_played || 0
      if (r.match_id) a.matches.add(r.match_id)
    }
    for (const r of ms || []) {
      const c = careerAgg.get(r.player_id); if (c) addTo(c, r)
      if (r.match_id && matchSeason.get(r.match_id) === seasonYear) {
        const s = seasonAgg.get(r.player_id); if (s) addTo(s, r)
      }
    }

    // Training sessions: all-time, this-season window, and last-4-weeks (fallback fitness proxy).
    const fourWeeksAgo = new Date(Date.now() - 28 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    const { data: sessions } = await admin
      .from('training_sessions').select('id, session_date')
    const recentSessionIds = new Set<string>()
    const seasonSessionIds = new Set<string>()
    for (const s of sessions || []) {
      if (s.session_date >= fourWeeksAgo) recentSessionIds.add(s.id)
      if (s.session_date >= win.start && s.session_date < win.end) seasonSessionIds.add(s.id)
    }

    const { data: att } = await admin
      .from('training_attendance').select('player_id, session_id, attendance_status').in('player_id', ids)
    const mk = () => new Map<string, { present: number; total: number }>()
    const attAll = mk(); const attSeason = mk(); const attRecent = mk()
    for (const id of ids) { attAll.set(id, { present: 0, total: 0 }); attSeason.set(id, { present: 0, total: 0 }); attRecent.set(id, { present: 0, total: 0 }) }
    for (const r of att || []) {
      const present = String(r.attendance_status).toUpperCase() === 'P'
      const all = attAll.get(r.player_id); if (all) { all.total += 1; if (present) all.present += 1 }
      if (r.session_id && seasonSessionIds.has(r.session_id)) { const x = attSeason.get(r.player_id); if (x) { x.total += 1; if (present) x.present += 1 } }
      if (r.session_id && recentSessionIds.has(r.session_id)) { const x = attRecent.get(r.player_id); if (x) { x.total += 1; if (present) x.present += 1 } }
    }

    // Legacy baselines: all-time (career) and season-tagged (season Form).
    const legacyAll = await getLegacyPlayerTotals(admin, { playerIds: ids })
    const legacySeason = await getLegacyPlayerTotals(admin, { playerIds: ids, seasonYear })

    // Latest fitness test per player (decayed). Fallback to attendance proxy below.
    const fitness = await getLatestFitnessScores(admin, { playerIds: ids })
    const fitnessSource: Record<string, 'test' | 'attendance' | 'none'> = {}

    const rate = (p: number, t: number) => (t > 0 ? Math.round((p / t) * 100) : null)
    const emptyLegacy = { caps: 0, tries: 0, tackles_made: 0, minutes_played: 0, ball_carries: 0, yellow_cards: 0, red_cards: 0, points: 0, training_sessions: 0, training_present: 0 }

    const careerStats: PlayerStats[] = []
    const seasonStats: PlayerStats[] = []
    const seasonMinutesById = new Map<string, number>()

    for (const id of ids) {
      const position = positionById.get(id) || ''
      const category = categoryFor(position)
      const cA = careerAgg.get(id) || emptyAgg()
      const sA = seasonAgg.get(id) || emptyAgg()
      const lAll = legacyAll[id] || emptyLegacy
      const lSea = legacySeason[id] || emptyLegacy
      const aAll = attAll.get(id) || { present: 0, total: 0 }
      const aSea = attSeason.get(id) || { present: 0, total: 0 }
      const aRec = attRecent.get(id) || { present: 0, total: 0 }

      // Fitness: physio test (decayed) wins; else recent-attendance proxy; else none.
      const ft = fitness[id]
      const recentProxy = rate(aRec.present, aRec.total)
      let fitnessValue: number | null
      if (ft) { fitnessValue = ft.decayed; fitnessSource[id] = 'test' }
      else if (recentProxy !== null) { fitnessValue = recentProxy; fitnessSource[id] = 'attendance' }
      else { fitnessValue = null; fitnessSource[id] = 'none' }

      // Career attendance (incl. legacy sessions).
      const careerSessions = aAll.total + (lAll.training_sessions || 0)
      const careerPresent = aAll.present + (lAll.training_present || 0)
      // Season attendance (incl. that season's legacy sessions).
      const seasonSessions = aSea.total + (lSea.training_sessions || 0)
      const seasonPresent = aSea.present + (lSea.training_present || 0)

      careerStats.push({
        player_id: id, position, category,
        tackles_made: cA.tackles_made + (lAll.tackles_made || 0),
        tackles_missed: cA.tackles_missed,
        ball_handling_errors: cA.ball_handling_errors,
        carries: cA.carries + (lAll.ball_carries || 0),
        tries_scored: cA.tries_scored + (lAll.tries || 0),
        minutes_played: cA.minutes_played + (lAll.minutes_played || 0),
        attendance_rate: rate(careerPresent, careerSessions),
        recent_fitness: fitnessValue,
        caps: cA.matches.size + (lAll.caps || 0),
      })

      const seasonMinutes = sA.minutes_played + (lSea.minutes_played || 0)
      seasonMinutesById.set(id, seasonMinutes)
      seasonStats.push({
        player_id: id, position, category,
        tackles_made: sA.tackles_made + (lSea.tackles_made || 0),
        tackles_missed: sA.tackles_missed,
        ball_handling_errors: sA.ball_handling_errors,
        carries: sA.carries + (lSea.ball_carries || 0),
        tries_scored: sA.tries_scored + (lSea.tries || 0),
        minutes_played: seasonMinutes,
        attendance_rate: rate(seasonPresent, seasonSessions),
        recent_fitness: fitnessValue,
        caps: sA.matches.size + (lSea.caps || 0),
      })
    }

    const careerRatings = calculateRatings(careerStats, getDefaultWeights())
    const seasonRatings = calculateRatings(seasonStats, getFormWeights())

    const ratings: Record<string, PlayerRating & {
      stats: PlayerStats
      career_rating: number
      season_rating: number
      fitness_source: 'test' | 'attendance' | 'none'
      season_year: number
      career_caps: number
    }> = {}

    for (const s of seasonStats) {
      const id = s.player_id
      const seasonR = seasonRatings.get(id)
      const careerR = careerRatings.get(id)
      const career = careerStats.find((c) => c.player_id === id)
      if (!seasonR || !careerR) continue

      // Anchor: the player's career rating when there's real career data,
      // otherwise a neutral 50 so brand-new players aren't judged on nothing.
      const careerHasData = (career?.minutes_played || 0) >= 160 || (career?.caps || 0) >= 2
      const anchor = careerHasData ? careerR.overall_rating : 50
      const form = shrinkRating(seasonR.overall_rating, anchor, seasonMinutesById.get(id) || 0)

      ratings[id] = {
        ...seasonR,
        overall_rating: form,          // the card shows season Form
        season_rating: seasonR.overall_rating,
        career_rating: careerR.overall_rating,
        career_caps: career?.caps || 0,
        fitness_source: fitnessSource[id] || 'none',
        season_year: seasonYear,
        stats: s,                      // current-season figures for the modal/compare
      }
    }

    return NextResponse.json({ ratings, season_year: seasonYear, season_label: win.label })
  } catch (e: any) {
    console.error('[players/ratings]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
