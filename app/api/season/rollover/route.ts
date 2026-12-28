import { NextRequest, NextResponse } from 'next/server'
import { authSeasonAdmin, isAuthErr, isMissingSeasonTables } from '@/lib/seasonRollover'
import { getActiveSeasonYear, getSeasonWindow, seasonSpanLabel } from '@/lib/season'
import { ageGroupFor } from '@/lib/ageGroups'
import { db } from '@/lib/db-helpers'

export const dynamic = 'force-dynamic'

const LEAVER_STATUSES = ['suspended', 'inactive', 'fired']

type ProposedMove = {
  playerId: string; name: string
  fromAgeGroup: string | null; toAgeGroup: string; gender: string | null
  isGraduate: boolean
}

async function loadContext(admin: any) {
  const { data: club } = await admin
    .from('club_settings').select('*')
    .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
  const seasonStartMonth = club?.season_start_month || null
  const cutoffMonth = club?.age_cutoff_month ?? 1
  const cutoffDay = club?.age_cutoff_day ?? 1
  const current = getActiveSeasonYear(club?.current_season_year, seasonStartMonth)
  const next = current + 1

  // Players: identity/status/gender from user_profiles (DOB there is `birth_date`),
  // squad placement + authoritative `date_of_birth` from the players table.
  const [{ data: profiles }, { data: players }] = await Promise.all([
    admin.from('user_profiles').select('user_id, name, status, gender, birth_date').eq('role', 'player'),
    admin.from('players').select('user_id, squad_age_group, squad_gender, date_of_birth'),
  ])
  const squadBy = new Map((players || []).map((p: any) => [p.user_id, p]))

  return { club, seasonStartMonth, cutoffMonth, cutoffDay, current, next, profiles: profiles || [], squadBy }
}

function computeProposals(ctx: any): { moves: ProposedMove[]; leavers: any[] } {
  const moves: ProposedMove[] = []
  const leavers: any[] = []
  for (const p of ctx.profiles) {
    const squad: any = ctx.squadBy.get(p.user_id) || {}
    const dob = squad.date_of_birth || p.birth_date
    const gender = squad.squad_gender || p.gender || null
    const currentAgeGroup = squad.squad_age_group || ageGroupFor(dob, ctx.current, ctx.cutoffMonth, ctx.cutoffDay)
    const newAgeGroup = ageGroupFor(dob, ctx.next, ctx.cutoffMonth, ctx.cutoffDay)
    if (newAgeGroup && newAgeGroup !== currentAgeGroup) {
      moves.push({
        playerId: p.user_id, name: p.name || 'Unnamed player',
        fromAgeGroup: currentAgeGroup, toAgeGroup: newAgeGroup, gender,
        isGraduate: currentAgeGroup === 'U19' && newAgeGroup === 'Senior',
      })
    }
    if (LEAVER_STATUSES.includes(String(p.status))) {
      leavers.push({ playerId: p.user_id, name: p.name || 'Unnamed player', status: p.status })
    }
  }
  return { moves, leavers }
}

// GET — preview the rollover without changing anything.
export async function GET() {
  const auth = await authSeasonAdmin()
  if (isAuthErr(auth)) return auth.error
  try {
    const ctx = await loadContext(auth.admin)
    const { moves, leavers } = computeProposals(ctx)
    return NextResponse.json({
      currentSeason: ctx.current,
      currentLabel: seasonSpanLabel(ctx.seasonStartMonth, ctx.current),
      nextSeason: ctx.next,
      nextLabel: seasonSpanLabel(ctx.seasonStartMonth, ctx.next),
      seasonSet: typeof ctx.club?.current_season_year === 'number',
      snapshotCount: ctx.profiles.length,
      proposedMoves: moves,
      leavers,
    })
  } catch (e: any) {
    console.error('[season/rollover GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — execute the rollover with admin-confirmed selections.
export async function POST(request: NextRequest) {
  const auth = await authSeasonAdmin()
  if (isAuthErr(auth)) return auth.error
  const { admin, authUser } = auth
  try {
    const body = await request.json().catch(() => ({}))
    const confirmMoveIds: string[] = Array.isArray(body.confirmMoveIds) ? body.confirmMoveIds : []
    const archiveIds: string[] = Array.isArray(body.archiveIds) ? body.archiveIds : []

    const ctx = await loadContext(auth.admin)
    const { moves, leavers } = computeProposals(ctx)
    const { current, next, seasonStartMonth } = ctx

    // ── 1. Snapshot the closing (current) season ────────────────────────────
    const win = getSeasonWindow(seasonStartMonth, current)
    const [{ data: seasonMatches }, { data: seasonSessions }] = await Promise.all([
      admin.from('matches').select('id, result, score_our_team, score_opponent').gte('match_date', win.start).lt('match_date', win.end),
      admin.from('training_sessions').select('id').gte('session_date', win.start).lt('session_date', win.end),
    ])
    const matchIds = new Set((seasonMatches || []).map((m: any) => m.id))
    const sessionIds = new Set((seasonSessions || []).map((s: any) => s.id))

    const [{ data: allMs }, { data: allAtt }] = await Promise.all([
      admin.from('match_stats').select('player_id, match_id, tries_scored, tackles_made, minutes_played'),
      admin.from('training_attendance').select('player_id, session_id, attendance_status'),
    ])

    // Per-player aggregation within the season window.
    type Agg = { games: Set<string>; tries: number; tackles: number; minutes: number; sessions: number; present: number }
    const agg = new Map<string, Agg>()
    const get = (id: string) => {
      let a = agg.get(id); if (!a) { a = { games: new Set(), tries: 0, tackles: 0, minutes: 0, sessions: 0, present: 0 }; agg.set(id, a) } return a
    }
    for (const r of allMs || []) {
      if (!r.match_id || !matchIds.has(r.match_id)) continue
      const a = get(r.player_id); a.games.add(r.match_id)
      a.tries += r.tries_scored || 0; a.tackles += r.tackles_made || 0; a.minutes += r.minutes_played || 0
    }
    for (const r of allAtt || []) {
      if (!r.session_id || !sessionIds.has(r.session_id)) continue
      const a = get(r.player_id); a.sessions += 1
      if (String(r.attendance_status).toUpperCase() === 'P') a.present += 1
    }

    const playerSnapshots = ctx.profiles.map((p: any) => {
      const a = agg.get(p.user_id)
      const squad: any = ctx.squadBy.get(p.user_id) || {}
      return {
        season_year: current,
        player_id: p.user_id,
        player_name: p.name || 'Unnamed player',
        squad_age_group: squad.squad_age_group || null,
        squad_gender: squad.squad_gender || p.gender || null,
        games: a ? a.games.size : 0,
        tries: a?.tries || 0,
        tackles: a?.tackles || 0,
        minutes: a?.minutes || 0,
        sessions: a?.sessions || 0,
        present: a?.present || 0,
      }
    })

    // Club record for the window.
    const triesFor = (allMs || []).reduce((s: number, r: any) => s + (r.match_id && matchIds.has(r.match_id) ? (r.tries_scored || 0) : 0), 0)
    let won = 0, drawn = 0, lost = 0, played = 0, pointsFor = 0, pointsAgainst = 0
    for (const m of seasonMatches || []) {
      if (m.result) { played++; if (m.result === 'win') won++; else if (m.result === 'draw') drawn++; else if (m.result === 'loss') lost++ }
      pointsFor += m.score_our_team || 0
      pointsAgainst += m.score_opponent || 0
    }

    // Replace any existing snapshots for this season, then insert fresh ones.
    // (Delete-then-insert rather than upsert: the player uniqueness index is
    // partial — WHERE player_id IS NOT NULL — which can't be an ON CONFLICT
    // target.) This is the first write, so a missing table surfaces here.
    await admin.from('season_player_snapshots').delete().eq('season_year', current)
    const { error: psErr } = await admin.from('season_player_snapshots').insert(playerSnapshots)
    if (psErr) {
      if (isMissingSeasonTables(psErr)) return NextResponse.json({ error: 'Run migration 075_season_rollover.sql first.', migrationNeeded: true }, { status: 400 })
      throw psErr
    }
    await admin.from('season_club_snapshots').upsert(
      { season_year: current, played, won, drawn, lost, points_for: pointsFor, points_against: pointsAgainst, tries_for: triesFor, player_count: ctx.profiles.length },
      { onConflict: 'season_year' },
    )

    // ── 2. Apply confirmed squad advancements (server-computed targets only) ──
    const moveById = new Map(moves.map((m) => [m.playerId, m]))
    let advanced = 0
    for (const id of confirmMoveIds) {
      const m = moveById.get(id); if (!m) continue
      const { error } = await admin.from('players')
        .update({ squad_age_group: m.toAgeGroup, squad_gender: m.gender })
        .eq('user_id', id)
      if (!error) advanced++
    }

    // ── 3. Archive confirmed leavers ─────────────────────────────────────────
    const leaverIds = new Set(leavers.map((l) => l.playerId))
    const toArchive = archiveIds.filter((id) => leaverIds.has(id))
    let archived = 0
    if (toArchive.length) {
      const { error, count } = await admin.from('user_profiles')
        .update({ status: 'inactive' }, { count: 'exact' })
        .in('user_id', toArchive)
      if (!error) archived = count ?? toArchive.length
    }

    // ── 4. Advance the current season ────────────────────────────────────────
    if (ctx.club?.id) {
      await admin.from('club_settings').update({ current_season_year: next }).eq('id', ctx.club.id)
    }

    // ── 5. Notify the club ───────────────────────────────────────────────────
    const nextLabel = seasonSpanLabel(seasonStartMonth, next)
    const { data: recipients } = await admin
      .from('user_profiles').select('user_id').in('role', ['player', 'coach', 'asst_coach'])
    const recipientIds = (recipients || []).map((r: any) => r.user_id).filter((id: string) => id !== authUser.id)
    if (recipientIds.length) {
      await db.createNotificationForUsers(recipientIds, {
        title: `Season ${nextLabel} has started`,
        message: `A new season is underway. Stats now count toward ${nextLabel}; last season's totals are saved in the club's history.`,
        type: 'info',
      })
    }

    // ── 6. Audit ─────────────────────────────────────────────────────────────
    await admin.from('season_rollovers').insert({
      from_season: current, to_season: next,
      players_snapshotted: playerSnapshots.length, squads_advanced: advanced, players_archived: archived,
      rolled_by: authUser.id,
    })

    return NextResponse.json({
      ok: true, fromSeason: current, toSeason: next, nextLabel,
      snapshotted: playerSnapshots.length, advanced, archived, notified: recipientIds.length,
    })
  } catch (e: any) {
    console.error('[season/rollover POST]', e)
    if (isMissingSeasonTables(e)) return NextResponse.json({ error: 'Run migration 075_season_rollover.sql first.', migrationNeeded: true }, { status: 400 })
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
