// Squad-coach lookups shared by the players API (roster scoping), the coach's
// own "my squads" endpoint, and the move-request flow.

import { effectiveSquad } from '@/lib/squads'
import { ageGroupFor, getCurrentSeasonYear } from '@/lib/ageGroups'

/** The coach user_ids assigned to a given squad (age group + gender). */
export async function getCoachesForSquad(supabaseAdmin: any, ageGroup: string, gender: string): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from('squad_coaches')
    .select('coach_user_id')
    .eq('age_group', ageGroup)
    .eq('gender', gender)
  return (data || []).map((r: any) => r.coach_user_id)
}

/** A single player's current effective squad (explicit assignment over derived). */
export async function getPlayerEffectiveSquad(supabaseAdmin: any, userId: string) {
  const { data: pl } = await supabaseAdmin
    .from('players')
    .select('squad_age_group, squad_gender, date_of_birth, gender')
    .eq('user_id', userId)
    .maybeSingle()
  const { data: up } = await supabaseAdmin
    .from('user_profiles')
    .select('gender, birth_date')
    .eq('user_id', userId)
    .maybeSingle()
  const { data: club } = await supabaseAdmin
    .from('club_settings')
    .select('season_start_month, age_cutoff_month, age_cutoff_day')
    .order('updated_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const seasonYear = getCurrentSeasonYear(club?.season_start_month)
  const derivedAgeGroup = ageGroupFor(pl?.date_of_birth || up?.birth_date, seasonYear, club?.age_cutoff_month ?? 1, club?.age_cutoff_day ?? 1)
  const gender = up?.gender || pl?.gender || null
  return effectiveSquad({ squadAgeGroup: pl?.squad_age_group, squadGender: pl?.squad_gender, derivedAgeGroup, gender })
}

/**
 * The set of squad keys ("<age_group>:<gender>") a coach is assigned to, or
 * null when they have none (or migration 067 hasn't run) — callers treat null
 * as "not scoped" (sees everyone), a non-empty set as "scoped to these squads".
 */
export async function getCoachSquadKeys(supabaseAdmin: any, userId: string): Promise<Set<string> | null> {
  const { data, error } = await supabaseAdmin
    .from('squad_coaches')
    .select('age_group, gender')
    .eq('coach_user_id', userId)
  if (error || !data || data.length === 0) return null
  return new Set(data.map((r: any) => `${r.age_group}:${r.gender}`))
}
