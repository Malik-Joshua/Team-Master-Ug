import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'
import { getPlayerEffectiveSquad } from '@/lib/squadCoaches'

export const dynamic = 'force-dynamic'

// GET — the squads the current user coaches (for their dashboard / squads page).
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error } = await supabase.auth.getUser()
    if (error || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    const supabaseAdmin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

    const { data, error: rowsErr } = await supabaseAdmin
      .from('squad_coaches')
      .select('id, age_group, gender')
      .eq('coach_user_id', authUser.id)
      .order('created_at', { ascending: true })

    if (rowsErr) {
      // Table not there yet (42P01 / PostgREST PGRST205) → no squads, not an
      // error for the caller.
      if (rowsErr.code === '42P01' || rowsErr.code === 'PGRST205' || /schema cache|could not find the table/i.test(rowsErr.message || '')) {
        return NextResponse.json({ squads: [] })
      }
      throw rowsErr
    }

    const squads = (data || []).map((r: any) => ({
      id: r.id,
      age_group: r.age_group,
      gender: r.gender,
      name: squadName(r.age_group, r.gender),
    }))

    // Also resolve the caller's OWN squad (as a player) so the dashboard can
    // show "Senior Men" / "U19 Boys" on their profile. Non-fatal.
    let playerSquad: { age_group: string | null; gender: string | null; name: string | null } | null = null
    try {
      const eff = await getPlayerEffectiveSquad(supabaseAdmin, authUser.id)
      if (eff?.ageGroup) {
        // Prefer the full squad name ("Senior Men", "U19 Boys"); fall back to
        // the age-group tier ("Senior", "U19") when the player's gender isn't
        // set yet, so the badge still shows who they play for.
        const name = squadName(eff.ageGroup as any, (eff.gender as any) ?? null) || String(eff.ageGroup)
        playerSquad = { age_group: eff.ageGroup, gender: eff.gender ?? null, name }
      }
    } catch (e) {
      console.error('[my-squads] playerSquad resolve failed:', e)
    }

    return NextResponse.json({ squads, playerSquad })
  } catch (e: any) {
    console.error('[my-squads GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
