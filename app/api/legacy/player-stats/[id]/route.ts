import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

const EDITOR_ROLES = ['admin', 'data_admin']

async function authAdmin() {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !EDITOR_ROLES.includes(profile.role)) {
    return { error: NextResponse.json({ error: 'Unauthorized: admin access required' }, { status: 403 }) }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return { admin }
}

// PATCH — link an unlinked (name-only) legacy row to a real player, so its
// history reaches that player's profile. Guards the unique (player_id, season):
// if the player already has a legacy row for that season, we refuse rather than
// silently drop or double it — the admin edits the existing row instead.
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const a = await authAdmin()
  if ('error' in a) return a.error
  const body = await request.json().catch(() => ({}))
  const player_id = body.player_id ? String(body.player_id) : null
  if (!player_id) return NextResponse.json({ error: 'player_id is required to link' }, { status: 400 })

  const { data: current, error: curErr } = await a.admin
    .from('legacy_player_season_stats').select('id, season_year').eq('id', params.id).maybeSingle()
  if (curErr || !current) return NextResponse.json({ error: 'Row not found' }, { status: 404 })

  const { data: clash } = await a.admin
    .from('legacy_player_season_stats').select('id')
    .eq('player_id', player_id).eq('season_year', current.season_year).maybeSingle()
  if (clash?.id) {
    return NextResponse.json({
      error: `That player already has a legacy record for this season. Edit that one instead of linking a second.`,
      code: 'link_conflict',
    }, { status: 409 })
  }

  const { data, error } = await a.admin
    .from('legacy_player_season_stats').update({ player_id, updated_at: new Date().toISOString() })
    .eq('id', params.id).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ row: data })
}

// DELETE — remove one legacy player baseline row.
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  const a = await authAdmin()
  if ('error' in a) return a.error
  const { error: delErr } = await a.admin.from('legacy_player_season_stats').delete().eq('id', params.id)
  if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
