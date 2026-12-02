import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'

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

    return NextResponse.json({ squads })
  } catch (e: any) {
    console.error('[my-squads GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
