import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

// Who may do what with legacy data:
//  - WRITE (enter / import / link / delete): Data Admin only. The owner/admin
//    oversees but doesn't key in history (no time), coaches never write.
//  - READ (view, search): Data Admin, Admin, and Coaches / Asst Coaches.
export const LEGACY_WRITE_ROLES = ['data_admin']
export const LEGACY_READ_ROLES = ['data_admin', 'admin', 'coach', 'asst_coach']

type AuthOk = { authUser: any; admin: any; role: string }
type AuthErr = { error: NextResponse }

async function authLegacy(allowed: string[], writeMsg: string): Promise<AuthOk | AuthErr> {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !allowed.includes(profile.role)) {
    return { error: NextResponse.json({ error: writeMsg }, { status: 403 }) }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return { authUser, admin, role: profile.role }
}

export function authLegacyRead() {
  return authLegacy(LEGACY_READ_ROLES, 'Unauthorized: you cannot view legacy data')
}

export function authLegacyWrite() {
  return authLegacy(LEGACY_WRITE_ROLES, 'Only the Data Admin can enter or change legacy data')
}
