// Squad-coach lookups shared by the players API (roster scoping) and the
// coach's own "my squads" endpoint.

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
