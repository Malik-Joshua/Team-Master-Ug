// Formats the permanent club player number for display.
//
// The database stores the number as a plain integer (see migration 063). The
// club prefix is cosmetic and derived from the club name, so renaming the club
// changes how numbers *display* but never the underlying permanent integer.

/**
 * Derive the short club prefix from the club name, e.g.
 * "THE STANBIC BLACK PIRATES" -> "SBP". Skips a leading "The", takes the first
 * letter of up to three significant words. Falls back to "PLR".
 */
export function clubNumberPrefix(clubName?: string | null): string {
  const initials = (clubName || '')
    .split(/\s+/)
    .filter((w) => w && !/^the$/i.test(w))
    .slice(0, 3)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('')
  return initials || 'PLR'
}

/**
 * Render a stored player number as the club-prefixed, zero-padded id shown to
 * users, e.g. formatPlayerNumber(1, "Stanbic Black Pirates") -> "SBP-0001".
 * Returns null when the player has no number yet (e.g. before migration 063 is
 * applied), so callers can choose their own fallback.
 */
export function formatPlayerNumber(n: number | null | undefined, clubName?: string | null): string | null {
  if (n === null || n === undefined) return null
  return `${clubNumberPrefix(clubName)}-${String(n).padStart(4, '0')}`
}
