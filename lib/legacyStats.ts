// Reconciliation of legacy (pre-TeamMaster) history into the live, row-derived
// stats. The live model counts/sums rows (caps = distinct match_stats matches;
// tries/tackles = sums; attendance = present ÷ recorded; club record from
// matches). Legacy baselines (migration 070) are ADDITIVE terms layered on top:
//
//     displayed total = Σ(live rows) + Σ(legacy baselines)
//
// Everything here degrades gracefully: if migration 070 hasn't been run yet the
// legacy tables don't exist, so these return empty/zero and callers are
// unaffected (they just show live-only numbers, as before).

/** True when an error means the legacy tables aren't there yet (migration 070). */
export function isMissingLegacyTables(e: any): boolean {
  if (!e) return false
  const code = e.code || ''
  return (
    code === '42P01' || // undefined_table
    code === 'PGRST205' || // PostgREST: table not in schema cache
    /relation .* does not exist|could not find the table|schema cache/i.test(e.message || '')
  )
}

export interface LegacyPlayerTotals {
  caps: number
  tries: number
  tackles_made: number
  minutes_played: number
  ball_carries: number
  yellow_cards: number
  red_cards: number
  points: number
  training_sessions: number
  training_present: number
}

function emptyPlayerTotals(): LegacyPlayerTotals {
  return {
    caps: 0, tries: 0, tackles_made: 0, minutes_played: 0, ball_carries: 0,
    yellow_cards: 0, red_cards: 0, points: 0, training_sessions: 0, training_present: 0,
  }
}

/**
 * Legacy baselines per linked player, summed across all seasons (or a single
 * season when `seasonYear` is given). Keyed by player_id. Named-only rows
 * (player_id NULL, not yet linked) are excluded — they can't reconcile to a
 * live player until linked. Returns {} when the tables are absent.
 */
export async function getLegacyPlayerTotals(
  supabaseAdmin: any,
  opts: { playerIds?: string[]; seasonYear?: number } = {},
): Promise<Record<string, LegacyPlayerTotals>> {
  try {
    let q = supabaseAdmin
      .from('legacy_player_season_stats')
      .select('player_id, caps, tries, tackles_made, minutes_played, ball_carries, yellow_cards, red_cards, points, training_sessions, training_present')
      .not('player_id', 'is', null)
    if (opts.seasonYear != null) q = q.eq('season_year', opts.seasonYear)
    if (opts.playerIds && opts.playerIds.length > 0) q = q.in('player_id', opts.playerIds)
    const { data, error } = await q
    if (error) {
      if (isMissingLegacyTables(error)) return {}
      throw error
    }
    const out: Record<string, LegacyPlayerTotals> = {}
    for (const r of data || []) {
      const id = r.player_id as string
      if (!out[id]) out[id] = emptyPlayerTotals()
      const t = out[id]
      t.caps += r.caps || 0
      t.tries += r.tries || 0
      t.tackles_made += r.tackles_made || 0
      t.minutes_played += r.minutes_played || 0
      t.ball_carries += r.ball_carries || 0
      t.yellow_cards += r.yellow_cards || 0
      t.red_cards += r.red_cards || 0
      t.points += r.points || 0
      t.training_sessions += r.training_sessions || 0
      t.training_present += r.training_present || 0
    }
    return out
  } catch (e) {
    if (isMissingLegacyTables(e)) return {}
    console.error('[legacyStats] getLegacyPlayerTotals failed:', e)
    return {}
  }
}

export interface LegacyClubTotals {
  played: number
  won: number
  drawn: number
  lost: number
  points_for: number
  points_against: number
  tries_for: number
  tries_against: number
}

function emptyClubTotals(): LegacyClubTotals {
  return { played: 0, won: 0, drawn: 0, lost: 0, points_for: 0, points_against: 0, tries_for: 0, tries_against: 0 }
}

/**
 * Club legacy record, summed across all seasons (or one season when given).
 * Returns zeros when the tables are absent.
 */
export async function getLegacyClubTotals(
  supabaseAdmin: any,
  opts: { seasonYear?: number } = {},
): Promise<LegacyClubTotals> {
  try {
    let q = supabaseAdmin
      .from('legacy_club_season_stats')
      .select('played, won, drawn, lost, points_for, points_against, tries_for, tries_against')
    if (opts.seasonYear != null) q = q.eq('season_year', opts.seasonYear)
    const { data, error } = await q
    if (error) {
      if (isMissingLegacyTables(error)) return emptyClubTotals()
      throw error
    }
    const out = emptyClubTotals()
    for (const r of data || []) {
      out.played += r.played || 0
      out.won += r.won || 0
      out.drawn += r.drawn || 0
      out.lost += r.lost || 0
      out.points_for += r.points_for || 0
      out.points_against += r.points_against || 0
      out.tries_for += r.tries_for || 0
      out.tries_against += r.tries_against || 0
    }
    return out
  } catch (e) {
    if (isMissingLegacyTables(e)) return emptyClubTotals()
    console.error('[legacyStats] getLegacyClubTotals failed:', e)
    return emptyClubTotals()
  }
}
