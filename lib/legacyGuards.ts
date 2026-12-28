// Shared server-side guards that keep legacy data from corrupting live stats.
// Used by the /api/legacy/* routes. Three defences:
//   1. Boundary — legacy may only describe seasons BEFORE the current live season.
//   2. One-method-per-season — a season's club record is carried EITHER as a
//      club-record baseline OR as detailed past fixtures, never both.
//   3. Duplicate detection — stable keys so re-entry updates instead of piling up.
import { getCurrentSeasonYear, getActiveSeasonYear } from '@/lib/season'

// Normalise a person/opponent name for duplicate matching: trim, collapse inner
// whitespace, lowercase. "  John   Okello " and "John Okello" collide.
export function normalizeName(name: string): string {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

// The club's current live season year. Legacy entries must be strictly before
// it. Uses the admin-set current_season_year (so a rolled-over season counts as
// past immediately), falling back to the calendar when it's unset.
export async function getLiveSeasonYear(admin: any): Promise<number> {
  try {
    const { data } = await admin
      .from('club_settings').select('*')
      .order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    return getActiveSeasonYear(data?.current_season_year, data?.season_start_month || null)
  } catch {
    return getCurrentSeasonYear(null)
  }
}

// Returns an error message if the season is not a valid legacy (past) season.
export function seasonBoundaryError(seasonYear: number, liveSeason: number): string | null {
  if (!Number.isFinite(seasonYear)) return 'A valid season is required'
  if (seasonYear >= liveSeason) {
    return `That season is the current/live season — TeamMaster already tracks it. Legacy data is only for seasons before this one.`
  }
  return null
}
