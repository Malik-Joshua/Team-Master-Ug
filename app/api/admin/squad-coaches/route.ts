import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

const AGE_GROUPS = ['U13', 'U15', 'U17', 'U19', 'Senior']
const COACH_ROLES = ['coach', 'asst_coach', 'sc_coach']

// The squad_coaches table is missing until migration 067 runs. Postgres reports
// 42P01, PostgREST reports PGRST205 ("could not find the table in schema cache").
const isMissingTable = (e: any) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|could not find the table/i.test(e.message || ''))

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Server configuration error')
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function requireRole(supabase: any, roles: string[]) {
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !roles.includes(profile.role)) {
    return { error: NextResponse.json({ error: 'Admin access required' }, { status: 403 }) }
  }
  return { authUser, profile }
}

// GET — list all squad→coach assignments (with coach names) + the coaches
// available to assign. Admin/data_admin only (this is a management surface).
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { error } = await requireRole(supabase, ['admin', 'data_admin'])
    if (error) return error

    const supabaseAdmin = admin()
    const { data: rows, error: rowsErr } = await supabaseAdmin
      .from('squad_coaches')
      .select('id, coach_user_id, age_group, gender, created_at')
      .order('created_at', { ascending: true })
    if (rowsErr) {
      if (isMissingTable(rowsErr)) {
        return NextResponse.json({ error: 'Run migration 067_squad_coaches.sql first.', migrationRequired: true }, { status: 500 })
      }
      throw rowsErr
    }

    // Resolve coach names, and list all coaches for the picker.
    const { data: coaches } = await supabaseAdmin
      .from('user_profiles')
      .select('user_id, name, role')
      .in('role', COACH_ROLES)
      .order('name', { ascending: true })
    const nameById: Record<string, string> = {}
    for (const c of coaches || []) nameById[c.user_id] = c.name

    const assignments = (rows || []).map((r: any) => ({
      id: r.id,
      coach_user_id: r.coach_user_id,
      coach_name: nameById[r.coach_user_id] || 'Unknown',
      age_group: r.age_group,
      gender: r.gender,
    }))

    return NextResponse.json({
      assignments,
      coaches: (coaches || []).map((c: any) => ({ user_id: c.user_id, name: c.name, role: c.role })),
    })
  } catch (e: any) {
    console.error('[squad-coaches GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — assign a coach to a squad. Body: { coach_user_id, age_group, gender }.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { error, authUser } = await requireRole(supabase, ['admin', 'data_admin']) as any
    if (error) return error

    const body = await request.json()
    const { coach_user_id } = body
    const age_group = String(body.age_group || '')
    const gender = String(body.gender || '')
    if (!coach_user_id || !AGE_GROUPS.includes(age_group) || !['male', 'female'].includes(gender)) {
      return NextResponse.json({ error: 'coach_user_id, a valid age_group and gender are required' }, { status: 400 })
    }

    const supabaseAdmin = admin()
    // The target must actually be a coach.
    const { data: coach } = await supabaseAdmin.from('user_profiles').select('role').eq('user_id', coach_user_id).single()
    if (!coach || !COACH_ROLES.includes(coach.role)) {
      return NextResponse.json({ error: 'That user is not a coach.' }, { status: 400 })
    }

    const { data, error: insErr } = await supabaseAdmin
      .from('squad_coaches')
      .upsert({ coach_user_id, age_group, gender, created_by: authUser.id }, { onConflict: 'coach_user_id,age_group,gender' })
      .select()
      .single()
    if (insErr) {
      if (isMissingTable(insErr)) {
        return NextResponse.json({ error: 'Run migration 067_squad_coaches.sql first.', migrationRequired: true }, { status: 500 })
      }
      throw insErr
    }

    return NextResponse.json({ assignment: data })
  } catch (e: any) {
    console.error('[squad-coaches POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE — drop an assignment by id (?id=...).
export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { error } = await requireRole(supabase, ['admin', 'data_admin'])
    if (error) return error

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

    const supabaseAdmin = admin()
    const { error: delErr } = await supabaseAdmin.from('squad_coaches').delete().eq('id', id)
    if (delErr) throw delErr

    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[squad-coaches DELETE]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
