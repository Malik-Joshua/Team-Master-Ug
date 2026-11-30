// Automatic age-group calculation.
//
// A player's age group is derived from their date of birth and the club's
// cut-off date (a club setting, default 1 January), recalculated each season —
// never hard-coded. A player belongs to "U-N" when their age AT THE CUT-OFF
// DATE of the season is under N. With a 1 January cut-off this reproduces the
// usual birth-year table exactly:
//   U13 = age ≤12,  U15 = 13–14,  U17 = 15–16,  U19 = 17–18,  Senior = 19+.
// The admin can move the cut-off to match their league without any code change.

import { getCurrentSeasonStart } from '@/lib/season'

export type AgeGroup = 'U13' | 'U15' | 'U17' | 'U19' | 'Senior'

// Ordered youngest→oldest. A player falls into the first band whose
// maxAgeAtCutoff their age does not exceed; anyone older is Senior.
export const AGE_BANDS: { group: Exclude<AgeGroup, 'Senior'>; maxAgeAtCutoff: number }[] = [
  { group: 'U13', maxAgeAtCutoff: 12 },
  { group: 'U15', maxAgeAtCutoff: 14 },
  { group: 'U17', maxAgeAtCutoff: 16 },
  { group: 'U19', maxAgeAtCutoff: 18 },
]

export const ALL_AGE_GROUPS: AgeGroup[] = ['U13', 'U15', 'U17', 'U19', 'Senior']

/** The current season's year (its start year), from the club's season start month. */
export function getCurrentSeasonYear(seasonStartMonth?: string | null, now: Date = new Date()): number {
  return parseInt(getCurrentSeasonStart(seasonStartMonth, now).split('-')[0], 10)
}

/**
 * A player's age on the season's cut-off date, i.e. (seasonYear, cutoffMonth,
 * cutoffDay). Returns null for a missing/invalid DOB. Computed in UTC so it
 * doesn't drift with the server timezone.
 */
export function ageAtCutoff(
  dob: string | Date | null | undefined,
  seasonYear: number,
  cutoffMonth = 1,
  cutoffDay = 1,
): number | null {
  if (!dob) return null
  const d = dob instanceof Date ? dob : new Date(dob)
  if (isNaN(d.getTime())) return null
  const cutoff = new Date(Date.UTC(seasonYear, (cutoffMonth || 1) - 1, cutoffDay || 1))
  let age = cutoff.getUTCFullYear() - d.getUTCFullYear()
  const monthDiff = cutoff.getUTCMonth() - d.getUTCMonth()
  if (monthDiff < 0 || (monthDiff === 0 && cutoff.getUTCDate() < d.getUTCDate())) age--
  return age
}

/**
 * The player's age group for the season, or null when DOB is unknown.
 * formatPlayerAgeGroup("2014-06-01", 2027) -> "U13".
 */
export function ageGroupFor(
  dob: string | Date | null | undefined,
  seasonYear: number,
  cutoffMonth = 1,
  cutoffDay = 1,
): AgeGroup | null {
  const age = ageAtCutoff(dob, seasonYear, cutoffMonth, cutoffDay)
  if (age === null) return null
  for (const band of AGE_BANDS) {
    if (age <= band.maxAgeAtCutoff) return band.group
  }
  return 'Senior'
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** Human label for a cut-off, e.g. (1, 1) -> "1 January". */
export function formatCutoff(cutoffMonth = 1, cutoffDay = 1): string {
  const name = MONTH_NAMES[(cutoffMonth || 1) - 1] || 'January'
  return `${cutoffDay || 1} ${name}`
}
