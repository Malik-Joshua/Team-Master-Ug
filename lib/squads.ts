// Squad = age group + gender.
//
// A player's squad name is derived from their auto-calculated age group (see
// lib/ageGroups.ts) and their gender: senior players form the men's/women's
// squads, younger age groups the boys'/girls' squads. Returns null when either
// piece is unknown so callers can fall back to showing just the age group.

import type { AgeGroup } from '@/lib/ageGroups'

export type Gender = 'male' | 'female'

/** Gender word for a squad label — Men/Women at senior, Boys/Girls at age-grade. */
export function genderLabel(gender: Gender, ageGroup: AgeGroup): string {
  if (ageGroup === 'Senior') return gender === 'male' ? 'Men' : 'Women'
  return gender === 'male' ? 'Boys' : 'Girls'
}

/** e.g. squadName('Senior','female') -> "Senior Women"; ('U19','male') -> "U19 Boys". */
export function squadName(ageGroup: AgeGroup | null | undefined, gender: Gender | null | undefined): string | null {
  if (!ageGroup || !gender) return null
  const prefix = ageGroup === 'Senior' ? 'Senior' : ageGroup
  return `${prefix} ${genderLabel(gender, ageGroup)}`
}

/** All squads the club can field, oldest→youngest, men's then women's — handy for filters. */
export const ALL_SQUADS: string[] = (['Senior', 'U19', 'U17', 'U15', 'U13'] as AgeGroup[]).flatMap(
  (ag) => [squadName(ag, 'male')!, squadName(ag, 'female')!],
)

/** Every squad as a concrete {ageGroup, gender, name} the admin can assign a coach to. */
export const SQUAD_DEFS: { ageGroup: AgeGroup; gender: Gender; name: string }[] = (['Senior', 'U19', 'U17', 'U15', 'U13'] as AgeGroup[]).flatMap(
  (ag) => (['male', 'female'] as Gender[]).map((g) => ({ ageGroup: ag, gender: g, name: squadName(ag, g)! })),
)

/** Stable key for a squad identity (age group + gender). */
export function squadKey(ageGroup: string | null | undefined, gender: string | null | undefined): string | null {
  if (!ageGroup || !gender) return null
  return `${ageGroup}:${gender}`
}

/**
 * A player's EFFECTIVE squad, resolving an explicit assignment over the derived
 * one: age group = explicit squad_age_group OR derived; gender = explicit
 * squad_gender OR the player's own gender. Returns the pieces plus the display
 * name and key.
 */
export function effectiveSquad(opts: {
  squadAgeGroup?: string | null
  squadGender?: string | null
  derivedAgeGroup?: string | null
  gender?: string | null
}): { ageGroup: string | null; gender: string | null; name: string | null; key: string | null } {
  const ageGroup = (opts.squadAgeGroup || opts.derivedAgeGroup || null) as AgeGroup | null
  const gender = (opts.squadGender || opts.gender || null) as Gender | null
  return {
    ageGroup,
    gender,
    name: squadName(ageGroup, gender),
    key: squadKey(ageGroup, gender),
  }
}
