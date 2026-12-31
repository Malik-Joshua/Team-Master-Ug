/**
 * Fitness tests — the real data source for the rating engine's "fitness" input.
 *
 * A physio (or S&C coach) records a dated 0-100 fitness score per player
 * (migration 080). The rating engine uses the most recent score, with a
 * staleness decay so an old test counts for less, and falls back to the
 * training-attendance proxy when a player has no test on record.
 *
 * This module only reads/writes the data + computes the decayed value. The
 * API route (app/api/fitness-tests) owns the per-role access checks.
 */

export interface FitnessTestRow {
  id: string
  player_id: string
  test_date: string
  score: number
  test_type: string | null
  raw_value: number | null
  raw_unit: string | null
  season_year: number | null
  notes: string | null
  recorded_by: string | null
  created_at: string
}

export interface LatestFitness {
  score: number          // raw recorded 0-100
  test_date: string
  weeks_old: number
  decayed: number        // score after staleness decay toward neutral (50)
}

// A fitness test older than this many weeks is treated as fully stale and the
// engine should prefer the attendance proxy. Between fresh and stale the score
// decays linearly toward a neutral 50.
const FULL_WEIGHT_WEEKS = 6     // <= 6 weeks old: full weight
const STALE_WEEKS = 16          // >= 16 weeks old: fully decayed to neutral
const NEUTRAL = 50

function weeksBetween(fromISO: string, to: Date): number {
  const from = new Date(fromISO + 'T00:00:00Z').getTime()
  const ms = to.getTime() - from
  return Math.max(0, ms / (7 * 24 * 60 * 60 * 1000))
}

/** Decay a fitness score toward neutral (50) as the test ages. */
export function decayFitness(score: number, weeksOld: number): number {
  if (weeksOld <= FULL_WEIGHT_WEEKS) return score
  if (weeksOld >= STALE_WEEKS) return NEUTRAL
  const t = (weeksOld - FULL_WEIGHT_WEEKS) / (STALE_WEEKS - FULL_WEIGHT_WEEKS)
  return Math.round(score + (NEUTRAL - score) * t)
}

/**
 * Latest fitness test per player, on or before `asOf` (default: now).
 * Returns a map keyed by player_id; players with no test are absent.
 */
export async function getLatestFitnessScores(
  admin: any,
  opts: { playerIds: string[]; asOf?: Date }
): Promise<Record<string, LatestFitness>> {
  const { playerIds } = opts
  const asOf = opts.asOf ?? new Date()
  const out: Record<string, LatestFitness> = {}
  if (!playerIds.length) return out

  const asOfISO = asOf.toISOString().slice(0, 10)
  const { data, error } = await admin
    .from('fitness_tests')
    .select('player_id, test_date, score')
    .in('player_id', playerIds)
    .lte('test_date', asOfISO)
    .order('test_date', { ascending: false })
  if (error || !data) return out

  // rows are newest-first; keep the first (latest) per player
  for (const r of data as Array<{ player_id: string; test_date: string; score: number }>) {
    if (out[r.player_id]) continue
    const weeks_old = weeksBetween(r.test_date, asOf)
    const score = Number(r.score)
    out[r.player_id] = {
      score,
      test_date: r.test_date,
      weeks_old: Math.round(weeks_old * 10) / 10,
      decayed: decayFitness(score, weeks_old),
    }
  }
  return out
}
