import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getCurrentSeasonStart, getCurrentSeasonLabel } from '@/lib/season'
import { getLegacyClubTotals, getLegacyPlayerTotals } from '@/lib/legacyStats'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()

    if (authError || !authUser) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    // Get user profile to verify admin/coach role
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('user_id', authUser.id)
      .single()

    // Check if user has club captain access (either directly or via linked account)
    let hasClubCaptainAccess = false
    if (profile?.role === 'player') {
      // Check if player has a linked club_captain account
      const { data: clubCaptainProfile } = await supabase
        .from('user_profiles')
        .select('role')
        .eq('role', 'club_captain')
        .eq('linked_player_id', authUser.id)
        .single()
      
      hasClubCaptainAccess = !!clubCaptainProfile
    }

    if (!profile || (!['admin', 'coach', 'asst_coach', 'sc_coach', 'data_admin', 'club_captain'].includes(profile.role) && !hasClubCaptainAccess)) {
      return NextResponse.json(
        { error: 'Unauthorized: Admin/Coach/Data Admin/Club Captain access required' },
        { status: 403 }
      )
    }

    // Use service role to bypass RLS for admin queries
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json(
        { error: 'Server configuration error' },
        { status: 500 }
      )
    }

    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })

    // Get all statistics
    const [
      { count: totalUsersCount },
      { count: totalPlayersCount },
      { count: activePlayersCount },
      { count: totalStaffCount },
      { data: transactions },
      { count: inventoryCount },
      { count: totalMatchesCount },
      { count: totalTrainingSessionsCount },
      { data: matchStats },
      { data: matches },
      { data: activeInjuries },
      { data: activePlayerRows },
    ] = await Promise.all([
      supabaseAdmin.from('user_profiles').select('*', { count: 'exact', head: true }),
      supabaseAdmin.from('user_profiles').select('*', { count: 'exact', head: true }).eq('role', 'player'),
      supabaseAdmin.from('user_profiles').select('*', { count: 'exact', head: true }).eq('role', 'player').eq('status', 'active'),
      supabaseAdmin.from('user_profiles').select('*', { count: 'exact', head: true }).neq('role', 'player'),
      supabaseAdmin.from('financial_transactions').select('amount, type'),
      supabaseAdmin.from('inventory').select('*', { count: 'exact', head: true }),
      supabaseAdmin.from('matches').select('*', { count: 'exact', head: true }),
      supabaseAdmin.from('training_sessions').select('*', { count: 'exact', head: true }),
      supabaseAdmin.from('match_stats').select('tries_scored, tackles_made, minutes_played'),
      supabaseAdmin.from('matches').select('result'),
      // "Injured Players" used to be `totalPlayers - activePlayers`, derived
      // from user_profiles.status — a general-purpose field an admin can set
      // to 'injured'/'inactive'/'suspended' for any reason, on the Players
      // page. It has zero connection to the actual `injuries` table the
      // physio maintains, so it drifted out of sync with real injury
      // records. Count distinct players with a currently-active injury
      // record instead, so this stat reflects the physio's actual data.
      supabaseAdmin.from('injuries').select('player_id').eq('status', 'active'),
      supabaseAdmin.from('user_profiles').select('user_id').eq('role', 'player').eq('status', 'active'),
    ])

    const injuredIdSet = new Set((activeInjuries || []).map((i: any) => i.player_id))
    const injuredPlayersCount = injuredIdSet.size
    // Available = active status AND not carrying an active injury. A player can
    // be status 'active' but injured (the two are tracked separately), so the
    // available count must exclude the injured, otherwise it reads as the whole
    // active squad even when players are hurt.
    const availablePlayersCount = (activePlayerRows || []).filter((p: any) => !injuredIdSet.has(p.user_id)).length

    const totalRevenue = transactions?.filter(t => t.type === 'revenue')
      .reduce((sum, t) => sum + parseFloat(t.amount?.toString() || '0'), 0) || 0
    
    const totalExpenses = transactions?.filter(t => t.type === 'expense')
      .reduce((sum, t) => sum + parseFloat(t.amount?.toString() || '0'), 0) || 0

    const totalTries = matchStats?.reduce((sum, stat) => sum + (stat.tries_scored || 0), 0) || 0
    const totalTackles = matchStats?.reduce((sum, stat) => sum + (stat.tackles_made || 0), 0) || 0
    const totalMinutes = matchStats?.reduce((sum, stat) => sum + (stat.minutes_played || 0), 0) || 0
    const avgMinutes = totalMatchesCount && totalMatchesCount > 0 ? Math.round(totalMinutes / totalMatchesCount) : 0

    const wins = matches?.filter(m => m.result === 'win').length || 0
    const totalPlayed = matches?.filter(m => m.result).length || 0
    const winRate = totalPlayed > 0 ? Math.round((wins / totalPlayed) * 100) : 0

    // Get top performers with accurate stats (service role, bypass RLS).
    //
    // Ranked PER SEASON, not all-time — a season is a rolling 12-month
    // window starting at club_settings.season_start_month (see
    // lib/season.ts). Without this, a club that's played for years just
    // accumulates one permanent, unchanging leaderboard; scoping it to the
    // current season resets the competition every year, which is the whole
    // point of tracking a "season" at all.
    let topPerformers: any[] = []
    let seasonLabel = getCurrentSeasonLabel(null)
    try {
      const { data: clubSettings } = await supabaseAdmin
        .from('club_settings')
        .select('season_start_month')
        .order('updated_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
      const seasonStart = getCurrentSeasonStart(clubSettings?.season_start_month)
      seasonLabel = getCurrentSeasonLabel(clubSettings?.season_start_month)

      const [{ data: players }, { data: allMatchStats }, { data: attendance }, { data: seasonMatches }, { data: seasonSessions }] = await Promise.all([
        supabaseAdmin
          .from('user_profiles')
          .select('user_id, name, status')
          .eq('role', 'player'),
        supabaseAdmin
          .from('match_stats')
          .select('match_id, player_id, tries_scored, tackles_made, minutes_played'),
        supabaseAdmin
          .from('training_attendance')
          .select('session_id, player_id, attendance_status'),
        // Matches / sessions that fall inside the CURRENT season — used to
        // filter match_stats / training_attendance down to season-only
        // below, since neither of those tables stores a date itself.
        supabaseAdmin
          .from('matches')
          .select('id')
          .gte('match_date', seasonStart),
        supabaseAdmin
          .from('training_sessions')
          .select('id')
          .gte('session_date', seasonStart),
      ])

      const seasonMatchIds = new Set((seasonMatches || []).map((m: any) => m.id))
      const seasonSessionIds = new Set((seasonSessions || []).map((s: any) => s.id))
      const seasonMatchStats = (allMatchStats || []).filter((stat: any) => seasonMatchIds.has(stat.match_id))
      const seasonAttendance = (attendance || []).filter((att: any) => seasonSessionIds.has(att.session_id))

      if (players && players.length > 0) {
        const playerIds = players.map((p) => p.user_id)
        const { data: playerDetails } = await supabaseAdmin
          .from('players')
          .select('user_id, position')
          .in('user_id', playerIds)

        const positionMap: Record<string, string> = {}
        if (playerDetails) {
          playerDetails.forEach((p: any) => {
            positionMap[p.user_id] = p.position
          })
        }

        const performers = players.map((player) => {
          const playerStats = seasonMatchStats.filter((stat: any) => stat.player_id === player.user_id)
          const playerAttendance = seasonAttendance.filter((att: any) => att.player_id === player.user_id)

          const totalMatches = new Set(playerStats.map((stat: any) => stat.match_id)).size
          const totalTries = playerStats.reduce((sum: number, stat: any) => sum + (stat.tries_scored || 0), 0)
          const totalTackles = playerStats.reduce((sum: number, stat: any) => sum + (stat.tackles_made || 0), 0)
          const totalMinutes = playerStats.reduce((sum: number, stat: any) => sum + (stat.minutes_played || 0), 0)

          const presentCount = playerAttendance.filter((att: any) => att.attendance_status === 'P').length
          const totalSessions = playerAttendance.length
          const attendanceRate = totalSessions > 0 ? (presentCount / totalSessions) * 100 : 0

          return {
            playerId: player.user_id,
            name: player.name,
            status: player.status,
            position: positionMap[player.user_id] || null,
            totalMatches,
            totalTries,
            totalTackles,
            totalMinutes,
            avgMinutes: totalMatches > 0 ? Math.round(totalMinutes / totalMatches) : 0,
            attendanceRate: Math.round(attendanceRate * 10) / 10,
            totalSessions,
            presentCount,
            performanceScore: (totalTries * 10) + (totalTackles * 2) + (attendanceRate || 0),
          }
        })

        topPerformers = performers
          .sort((a: any, b: any) => {
            if (b.performanceScore !== a.performanceScore) return b.performanceScore - a.performanceScore
            if (b.totalTries !== a.totalTries) return b.totalTries - a.totalTries
            if (b.totalTackles !== a.totalTackles) return b.totalTackles - a.totalTackles
            return (b.attendanceRate || 0) - (a.attendanceRate || 0)
          })
          .slice(0, 10)
      }
    } catch (perfError) {
      console.error('Error fetching top performers:', perfError)
    }

    // --- Fold in legacy (pre-TeamMaster) history so the club's all-time
    // numbers reflect its true record. Club-level tries/record come from the
    // club baseline; club-wide tackles from the sum of player baselines.
    // No-op until migration 070 is run / data is entered.
    const legacyClub = await getLegacyClubTotals(supabaseAdmin)
    const legacyPlayers = await getLegacyPlayerTotals(supabaseAdmin)
    const legacyTackles = Object.values(legacyPlayers).reduce((sum, t) => sum + t.tackles_made, 0)

    const combinedMatches = (totalMatchesCount || 0) + legacyClub.played
    const combinedTries = totalTries + legacyClub.tries_for
    const combinedTackles = totalTackles + legacyTackles
    const legacyDecided = legacyClub.won + legacyClub.drawn + legacyClub.lost
    const combinedWins = wins + legacyClub.won
    const combinedDecided = totalPlayed + legacyDecided
    const combinedWinRate = combinedDecided > 0 ? Math.round((combinedWins / combinedDecided) * 100) : 0

    return NextResponse.json({
      totalUsers: totalUsersCount || 0,
      totalPlayers: totalPlayersCount || 0,
      activePlayers: activePlayersCount || 0,
      availablePlayers: availablePlayersCount,
      injuredPlayers: injuredPlayersCount,
      totalStaff: totalStaffCount || 0,
      totalRevenue: Math.round(totalRevenue),
      totalExpenses: Math.round(totalExpenses),
      inventoryItems: inventoryCount || 0,
      totalMatches: combinedMatches,
      totalTrainingSessions: totalTrainingSessionsCount || 0,
      totalTries: combinedTries,
      totalTackles: combinedTackles,
      avgMinutes,
      winRate: combinedWinRate,
      topPerformers,
      seasonLabel,
    })
  } catch (error: any) {
    console.error('Error fetching admin statistics:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to fetch statistics' },
      { status: 500 }
    )
  }
}

