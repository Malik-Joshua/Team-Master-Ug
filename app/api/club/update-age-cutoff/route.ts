import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

/**
 * POST /api/club/update-age-cutoff
 *
 * Admin-only. Sets the club's age-group cut-off date (month + day) on the
 * active club_settings row — the date age groups are calculated against each
 * season (see lib/ageGroups.ts). Same active-row convention as update-name.
 *
 * Body: { month: number (1-12), day: number (1-31) }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
    if (authError || !authUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('user_id', authUser.id)
      .single()
    if (profile?.role !== 'admin') {
      return NextResponse.json({ error: 'Only the club admin can change the age cut-off' }, { status: 403 })
    }

    const body = await request.json()
    const month = Number(body.month)
    const day = Number(body.day)
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return NextResponse.json({ error: 'Month must be between 1 and 12' }, { status: 400 })
    }
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      return NextResponse.json({ error: 'Day must be between 1 and 31' }, { status: 400 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }
    const admin = createServiceClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: rows } = await admin
      .from('club_settings')
      .select('id')
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)

    if (!rows || !rows[0]) {
      return NextResponse.json({ error: 'No club settings found. Complete club onboarding first.' }, { status: 404 })
    }

    const { error: updateError } = await admin
      .from('club_settings')
      .update({ age_cutoff_month: month, age_cutoff_day: day, updated_at: new Date().toISOString() })
      .eq('id', rows[0].id)

    if (updateError) {
      // Surface the "run migration 064" case clearly.
      if (updateError.code === '42703' || /age_cutoff/.test(updateError.message || '')) {
        return NextResponse.json(
          { error: 'Age cut-off columns not found. Run migration 064_age_cutoff_settings.sql first.', migrationRequired: true },
          { status: 500 }
        )
      }
      return NextResponse.json({ error: `Failed to update cut-off: ${updateError.message}` }, { status: 500 })
    }

    return NextResponse.json({ age_cutoff_month: month, age_cutoff_day: day })
  } catch (error: any) {
    console.error('[update-age-cutoff] error:', error)
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 })
  }
}
