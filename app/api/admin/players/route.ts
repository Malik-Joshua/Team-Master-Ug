import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { formatPlayerNumber } from '@/lib/playerNumber'
import { ageGroupFor, getCurrentSeasonYear } from '@/lib/ageGroups'
import { effectiveSquad } from '@/lib/squads'
import { getCoachSquadKeys } from '@/lib/squadCoaches'
import { getLegacyPlayerTotals } from '@/lib/legacyStats'
import { getSquadsForRecords, AGE_GROUPS } from '@/lib/recordSquads'

export const dynamic = 'force-dynamic'

// club_captain gets read-only access to the roster (their dashboard shows
// "Total Players" and other team-wide summaries) — without it here, that
// fetch 403s, the dashboard's catch block swallows the error silently, and
// the card just shows 0.
//
// physio likewise needs the roster: the "Record New Injury" form populates
// its player dropdown from here, and the injury cards resolve player_id ->
// name from the same response. Without it the physio got a 403, leaving the
// dropdown empty and every injury card labelled "Unknown Player".
const PLAYER_ROSTER_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach', 'club_captain', 'physio', 'finance_admin']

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

    // A club captain's OWN login is always their real PLAYER account (see
    // app/api/players/[id]/club-captain — the "club_captain" profile row is
    // a separate, never-logged-into system account that only exists to
    // mark who's captain; the person always signs in as themselves). So
    // when a captain reaches this route, `profile.role` here resolves to
    // 'player', not 'club_captain' — the flat PLAYER_ROSTER_ROLES check
    // above can never see them. Same lookup already used successfully in
    // /api/admin/statistics and /api/admin/injuries: if this is a player,
    // check whether a club_captain profile is linked to them.
    let hasClubCaptainAccess = false
    if (profile?.role === 'player') {
      const { data: clubCaptainProfile } = await supabase
        .from('user_profiles')
        .select('role')
        .eq('role', 'club_captain')
        .eq('linked_player_id', authUser.id)
        .maybeSingle()
      hasClubCaptainAccess = !!clubCaptainProfile
    }

    if (!profile || (!PLAYER_ROSTER_ROLES.includes(profile.role) && !hasClubCaptainAccess)) {
      return NextResponse.json(
        { error: 'Unauthorized: Owner, team manager, coach, or assistant coach access required' },
        { status: 403 }
      )
    }

    // Use service role to bypass RLS for admin queries
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('Missing environment variables:', {
        hasUrl: !!supabaseUrl,
        hasKey: !!supabaseServiceKey
      })
      return NextResponse.json(
        { error: 'Server configuration error: Missing SUPABASE_SERVICE_ROLE_KEY environment variable' },
        { status: 500 }
      )
    }

    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })

    // Get player details from players table first (this is the source of truth)
    let playerDetailsMap: Record<string, any> = {}
    let playerUserIds: string[] = []
    
    try {
      const { data: playerDetails, error: detailsError } = await supabaseAdmin
        .from('players')
        .select('*')
      
      if (!detailsError && playerDetails) {
        playerDetails.forEach((detail: any) => {
          playerDetailsMap[detail.user_id] = detail
          playerUserIds.push(detail.user_id)
        })
        console.log(`Found ${playerDetails.length} players in players table`)
      } else if (detailsError) {
        console.error('Error fetching from players table:', detailsError)
        // If players table doesn't exist or has an error, we'll fall back to user_profiles
      }
    } catch (err) {
      // players table might not exist, that's okay
      console.log('Note: players table not found or error accessing it:', err)
    }

    // Get user profiles for players that exist in the players table
    // If no players in players table, get all players from user_profiles (for backward compatibility)
    let query = supabaseAdmin
      .from('user_profiles')
      .select('*')
      .eq('role', 'player')
    
    // Only include players that exist in players table if we have any
    if (playerUserIds.length > 0) {
      query = query.in('user_id', playerUserIds)
    }
    
    const { data: players, error: playersError } = await query.order('name', { ascending: true })

    if (playersError) {
      console.error('Error fetching players from Supabase:', playersError)
      console.error('Error details:', JSON.stringify(playersError, null, 2))
      return NextResponse.json(
        { 
          error: `Failed to fetch players: ${playersError.message}`,
          details: process.env.NODE_ENV === 'development' ? playersError : undefined,
          code: playersError.code,
          hint: playersError.hint
        },
        { status: 500 }
      )
    }

    // Filter to only include players that exist in players table (if we have any)
    const validPlayers = playerUserIds.length > 0
      ? players?.filter((p: any) => playerUserIds.includes(p.user_id)) || []
      : players || []

    console.log(`Fetched ${validPlayers.length} valid players (${playerUserIds.length} in players table, ${players?.length || 0} in user_profiles)`)
    if (validPlayers && validPlayers.length > 0) {
      console.log('Sample player:', validPlayers[0])
    }

    // Load match stats for accurate games/tries/tackles
    const { data: matchStats, error: matchStatsError } = await supabaseAdmin
      .from('match_stats')
      .select('player_id, match_id, tries_scored, tackles_made')
      .in('player_id', validPlayers.map((p: any) => p.user_id))

    if (matchStatsError) {
      console.error('Error fetching match stats:', matchStatsError)
    }

    // Optional per-squad scoping (requirement 3, migration 069). When the
    // caller asks for a squad ("U19:male"), a player's attendance counts only
    // sessions tagged with that squad — PLUS any untagged session, which still
    // counts for everyone so nothing silently drops to zero before records are
    // tagged. Caps/tries stay career totals (uniform everywhere); only the
    // operational attendance rate is squad-scoped.
    const squadParam = (request.nextUrl.searchParams.get('squad') || '').trim()
    let scopeAge: string | null = null
    let scopeGender: string | null = null
    if (squadParam) {
      const [ag, g] = squadParam.split(':')
      if (AGE_GROUPS.includes(ag) && (g === 'male' || g === 'female')) { scopeAge = ag; scopeGender = g }
    }

    // Load training attendance so the roster can show sessions attended
    // alongside match performance. attendance_status uses single-letter
    // codes: 'P' present, 'X' absent, 'A' authorised/justified, 'I' injured.
    const { data: trainingAttendance, error: attendanceError } = await supabaseAdmin
      .from('training_attendance')
      .select('player_id, attendance_status, session_id')
      .in('player_id', validPlayers.map((p: any) => p.user_id))

    if (attendanceError) {
      console.error('Error fetching training attendance:', attendanceError)
    }

    // When scoping to a squad, work out which training sessions count: those
    // tagged with the squad, plus any with no squad tag at all.
    let sessionCounts: ((sessionId: string | null | undefined) => boolean) | null = null
    if (scopeAge && scopeGender) {
      const sessionIds = Array.from(new Set((trainingAttendance || []).map((r: any) => r.session_id).filter(Boolean))) as string[]
      const tags = await getSquadsForRecords(supabaseAdmin, 'training', sessionIds)
      sessionCounts = (sessionId) => {
        if (!sessionId) return true
        const t = tags[sessionId]
        if (!t || t.length === 0) return true // untagged counts for everyone
        return t.some((s) => s.ageGroup === scopeAge && s.gender === scopeGender)
      }
    }

    const attendanceByPlayer = new Map<string, { present: number; total: number }>()
    ;(trainingAttendance || []).forEach((row: any) => {
      if (!row.player_id) return
      if (sessionCounts && !sessionCounts(row.session_id)) return
      const entry = attendanceByPlayer.get(row.player_id) || { present: 0, total: 0 }
      entry.total += 1
      if (String(row.attendance_status).toUpperCase() === 'P') entry.present += 1
      attendanceByPlayer.set(row.player_id, entry)
    })

    const statsByPlayer = new Map<string, {
      matchIds: Set<string>
      tries: number
      tackles: number
    }>()

    ;(matchStats || []).forEach((stat: any) => {
      const entry = statsByPlayer.get(stat.player_id) || {
        matchIds: new Set<string>(),
        tries: 0,
        tackles: 0,
      }
      if (stat.match_id) entry.matchIds.add(stat.match_id)
      entry.tries += stat.tries_scored || 0
      entry.tackles += stat.tackles_made || 0
      statsByPlayer.set(stat.player_id, entry)
    })

    // Club settings drive the player-number prefix (e.g. SBP-0001) and the
    // age-group cut-off. One lookup ('*' so age_cutoff_* read safely before
    // migration 064), used for every row below.
    const { data: clubRow } = await supabaseAdmin
      .from('club_settings')
      .select('*')
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const clubName = clubRow?.club_nickname || null
    const cutoffMonth = clubRow?.age_cutoff_month ?? 1
    const cutoffDay = clubRow?.age_cutoff_day ?? 1
    const seasonYear = getCurrentSeasonYear(clubRow?.season_start_month)

    // Legacy baselines (pre-TeamMaster history) folded into each player's
    // totals so caps/tries/tackles/attendance everywhere reflect the player's
    // REAL career numbers — matching the dashboard's "incl. club history".
    // Keyed by player_id; empty (no-op) before migration 070.
    const legacyTotals = await getLegacyPlayerTotals(supabaseAdmin, {
      playerIds: validPlayers.map((p: any) => p.user_id).filter(Boolean),
    })

    // Format players data (using validPlayers instead of players)
    const formattedPlayers = validPlayers.map((player: any) => {
      const details = playerDetailsMap[player.user_id] || {}
      const playerStats = statsByPlayer.get(player.user_id)
      const legacy = legacyTotals[player.user_id]
      const ageGroup = ageGroupFor(details.date_of_birth || player.birth_date, seasonYear, cutoffMonth, cutoffDay)
      // Person-level gender (user_profiles, migration 066) wins; fall back to
      // any legacy players.gender (migration 065).
      const gender = player.gender || details.gender || null
      // Effective squad resolves an explicit assignment (migration 068) over
      // the derived age-group + gender.
      const eff = effectiveSquad({
        squadAgeGroup: details.squad_age_group,
        squadGender: details.squad_gender,
        derivedAgeGroup: ageGroup,
        gender,
      })
      return {
        id: player.user_id || player.id,
        user_id: player.user_id,
        name: player.name,
        email: player.email,
        phone: player.phone,
        profile_picture_url: player.profile_picture_url || null,
        position: details.position || player.position || '',
        category: details.category || '',
        // Permanent club player number (migration 063). Null until that
        // migration runs; formatted with the club prefix, e.g. SBP-0001.
        player_number: details.player_number ?? null,
        player_number_display: formatPlayerNumber(details.player_number, clubName),
        jersey_number: details.jersey_number || null,
        date_of_birth: details.date_of_birth || '',
        // Auto-calculated age group from DOB + club cut-off (null if no DOB).
        age_group: ageGroup,
        gender,
        // Effective squad (explicit assignment, else derived), e.g. "Senior Men".
        squad: eff.name,
        squad_age_group: eff.ageGroup,
        squad_gender: eff.gender,
        // True when the player sits in an explicitly-assigned squad.
        squad_explicit: !!details.squad_age_group,
        // Dual registration — optional second squad (migration 076).
        secondary_squad_age_group: details.secondary_squad_age_group ?? null,
        secondary_squad_gender: details.secondary_squad_gender ?? null,
        secondary_squad: details.secondary_squad_age_group
          ? effectiveSquad({ squadAgeGroup: details.secondary_squad_age_group, squadGender: details.secondary_squad_gender, derivedAgeGroup: details.secondary_squad_age_group, gender: details.secondary_squad_gender }).name
          : null,
        // Roster-only (login-less) + bio-banding note (migration 076).
        roster_only: player.roster_only ?? false,
        bio_band_note: player.bio_band_note ?? null,
        height_cm: details.height_cm || null,
        weight_kg: details.weight_kg || null,
        status: player.status || 'active',
        // Career counting stats include legacy baselines (the "real" totals,
        // matching the dashboard). Attendance stays live — it's an operational
        // rate for current commitment, and legacy session semantics differ.
        games_played: (playerStats ? playerStats.matchIds.size : 0) + (legacy?.caps ?? 0),
        tries: (playerStats ? playerStats.tries : 0) + (legacy?.tries ?? 0),
        tackles: (playerStats ? playerStats.tackles : 0) + (legacy?.tackles_made ?? 0),
        sessions_attended: attendanceByPlayer.get(player.user_id)?.present ?? 0,
        sessions_total: attendanceByPlayer.get(player.user_id)?.total ?? 0,
        // True when legacy history is folded into the career totals above, so
        // the UI can mark caps/tries/tackles as including club history.
        has_legacy: !!legacy && ((legacy.caps ?? 0) + (legacy.tries ?? 0) + (legacy.tackles_made ?? 0)) > 0,
      }
    }) || []

    // Coach scoping: a coach/asst_coach assigned to one or more squads only
    // sees players in those squads. A coach with no assignments is unscoped
    // (sees everyone), so existing coaches aren't suddenly blind.
    let visiblePlayers = formattedPlayers
    if (profile.role === 'coach' || profile.role === 'asst_coach') {
      const keys = await getCoachSquadKeys(supabaseAdmin, authUser.id)
      if (keys) {
        const coachSquads = [...keys].map((k) => { const [ag, g] = k.split(':'); return { ag, g } })
        visiblePlayers = formattedPlayers.filter((p: any) => {
          const pAg = p.squad_age_group
          const pG = p.squad_gender // effective gender; null when not set yet
          if (!pAg) return false
          // Match age group exactly; match gender when the player's is known,
          // otherwise show them to any coach of that age group (so the current
          // "Senior, no gender yet" players aren't hidden from their coach).
          return coachSquads.some((cs) => cs.ag === pAg && (pG == null || pG === cs.g))
        })
      }
    }

    console.log(`Fetched ${visiblePlayers.length} players from database`)

    return NextResponse.json({
      players: visiblePlayers,
      count: visiblePlayers.length
    })
  } catch (error: any) {
    console.error('Error fetching players:', error)
    console.error('Error stack:', error.stack)
    return NextResponse.json(
      { 
        error: error.message || 'Failed to fetch players',
        type: error.constructor?.name,
        details: process.env.NODE_ENV === 'development' ? {
          message: error.message,
          stack: error.stack,
          name: error.name
        } : undefined
      },
      { status: 500 }
    )
  }
}

// Suspend / fire / reinstate a player — admin only. Mirrors the staff
// equivalent in /api/admin/staff so the Players screen has the same lifecycle
// controls the Staff screen does.
export async function PATCH(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()

    if (authError || !authUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('user_id', authUser.id)
      .single()

    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Unauthorized: Admin access required' }, { status: 403 })
    }

    let body: any
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const { userId, action } = body
    if (!userId || !['suspend', 'fire', 'reinstate'].includes(action)) {
      return NextResponse.json({ error: 'Invalid userId or action' }, { status: 400 })
    }
    if (userId === authUser.id) {
      return NextResponse.json({ error: 'You cannot perform this action on your own account' }, { status: 400 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }
    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    // Prefer the precise status ('suspended'/'fired'), which persists as itself
    // once migration 061 has widened the constraint. If the DB still has the
    // old constraint, that write fails — fall back to 'inactive' so the action
    // still works (matching the staff screen's pre-migration behaviour).
    const preciseStatus = action === 'reinstate' ? 'active' : action === 'suspend' ? 'suspended' : 'fired'
    const displayStatus = action === 'suspend' ? 'suspended' : action === 'fire' ? 'fired' : 'active'

    let updateError: any = null
    const first = await supabaseAdmin
      .from('user_profiles')
      .update({ status: preciseStatus })
      .eq('user_id', userId)
    updateError = first.error

    if (updateError && (updateError.code === '23514' || /check constraint/i.test(updateError.message || ''))) {
      const fallbackStatus = action === 'reinstate' ? 'active' : 'inactive'
      const retry = await supabaseAdmin
        .from('user_profiles')
        .update({ status: fallbackStatus })
        .eq('user_id', userId)
      updateError = retry.error
    }

    if (updateError) {
      console.error('Player status update error:', updateError)
      return NextResponse.json({ error: `Failed to update status: ${updateError.message}` }, { status: 500 })
    }

    // Notify the player (best-effort, non-fatal)
    const notifTitles: Record<string, string> = {
      suspend: 'Account Suspended',
      fire: 'Account Terminated',
      reinstate: 'Account Reinstated',
    }
    const notifMessages: Record<string, string> = {
      suspend: 'Your account has been suspended by the admin.',
      fire: 'Your account has been terminated. You no longer have access to the system.',
      reinstate: 'Your account has been reinstated. You can now log in again.',
    }
    try {
      await supabaseAdmin.from('notifications').insert({
        user_id: userId,
        title: notifTitles[action],
        message: notifMessages[action],
        type: action === 'reinstate' ? 'success' : 'warning',
      })
    } catch (notifErr) {
      console.error('Notification insert error (non-fatal):', notifErr)
    }

    return NextResponse.json({ success: true, status: displayStatus })
  } catch (error: any) {
    console.error('Player PATCH error:', error)
    return NextResponse.json({ error: error.message || 'An unexpected error occurred' }, { status: 500 })
  }
}

