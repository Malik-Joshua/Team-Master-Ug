import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getCoachSquadKeys, getPlayersInSquads, getPlayerEffectiveSquad } from '@/lib/squadCoaches'
import { getLatestFitnessScores } from '@/lib/fitnessTests'
import { squadName } from '@/lib/squads'

export const dynamic = 'force-dynamic'

// Roles that use the Fitness feature. The S&C coach is the owner; physio and
// admins can also record/track. The S&C coach's roster is scoped to the squads
// they're assigned to (via squad_coaches); physio/admin/data_admin see all.
const FITNESS_ROLES = ['sc_coach', 'physio', 'admin', 'data_admin']
const SEE_ALL_ROLES = ['physio', 'admin', 'data_admin']

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// GET — the players this user tracks fitness for, each with their latest
// fitness test (if any) and squad label. Scoped to the S&C coach's squads.
export async function GET(_request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const { data: profile } = await supabase
      .from('user_profiles').select('role').eq('user_id', authUser.id).single()
    const role = profile?.role || ''
    if (!FITNESS_ROLES.includes(role)) {
      return NextResponse.json({ error: 'You do not have access to the Fitness feature.' }, { status: 403 })
    }

    const sa = admin()
    if (!sa) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })

    // Scope: S&C coach → players in their assigned squads (null = none assigned
    // yet → treat as all, so an unassigned S&C coach isn't locked out).
    // physio/admin/data_admin → all players.
    let scopedIds: string[] | null = null
    if (!SEE_ALL_ROLES.includes(role)) {
      const keys = await getCoachSquadKeys(sa, authUser.id)
      if (keys && keys.size > 0) {
        scopedIds = await getPlayersInSquads(sa, Array.from(keys))
      }
    }

    // Load player profiles (name/avatar) for the roster.
    let q = sa.from('user_profiles')
      .select('user_id, name, profile_picture_url, status')
      .eq('role', 'player')
    if (scopedIds) {
      if (scopedIds.length === 0) return NextResponse.json({ players: [], scoped: true })
      q = q.in('user_id', scopedIds)
    }
    const { data: profiles } = await q.order('name', { ascending: true })
    const ids = (profiles || []).map((p: any) => p.user_id)

    // Latest fitness test per player (decayed value drives the rating engine).
    const latest = await getLatestFitnessScores(sa, { playerIds: ids })

    // Squad label per player (so the coach sees who plays where).
    const squadByPlayer: Record<string, string | null> = {}
    await Promise.all(ids.map(async (id: string) => {
      try {
        const eff = await getPlayerEffectiveSquad(sa, id)
        squadByPlayer[id] = eff?.ageGroup ? (squadName(eff.ageGroup as any, (eff.gender as any) ?? null) || String(eff.ageGroup)) : null
      } catch { squadByPlayer[id] = null }
    }))

    const players = (profiles || []).map((p: any) => {
      const lf = latest[p.user_id]
      return {
        user_id: p.user_id,
        name: p.name,
        profile_picture_url: p.profile_picture_url || null,
        status: p.status || 'active',
        squad: squadByPlayer[p.user_id] || null,
        latest_fitness: lf ? { score: lf.score, test_date: lf.test_date, weeks_old: lf.weeks_old, decayed: lf.decayed } : null,
      }
    })

    return NextResponse.json({ players, scoped: scopedIds != null, canEdit: true })
  } catch (e: any) {
    console.error('[fitness/roster GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
