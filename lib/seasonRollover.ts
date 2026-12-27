import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

// Season rollover is an owner-level action: only the admin advances the season.
export const SEASON_ADMIN_ROLES = ['admin']

type AuthOk = { authUser: any; admin: any; role: string }
type AuthErr = { error: NextResponse }

export async function authSeasonAdmin(): Promise<AuthOk | AuthErr> {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !SEASON_ADMIN_ROLES.includes(profile.role)) {
    return { error: NextResponse.json({ error: 'Only an admin can manage the season' }, { status: 403 }) }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return { authUser, admin, role: profile.role }
}

export function isAuthErr(r: AuthOk | AuthErr): r is AuthErr {
  return (r as AuthErr).error !== undefined
}

// Missing-table detection, so the feature degrades gracefully before 075 is run.
export function isMissingSeasonTables(e: any): boolean {
  if (!e) return false
  const code = e.code || ''
  const msg = (e.message || '').toLowerCase()
  return code === '42P01' || code === 'PGRST205' ||
    /season_player_snapshots|season_club_snapshots|season_rollovers|current_season_year|does not exist|schema cache/.test(msg)
}
