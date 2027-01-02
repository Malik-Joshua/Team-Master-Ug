import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { seasonYearOfDate } from '@/lib/season'

export const dynamic = 'force-dynamic'

const WRITE_ROLES = ['physio', 'sc_coach', 'admin', 'data_admin']
const VIEW_ROLES = ['physio', 'sc_coach', 'admin', 'data_admin', 'coach', 'asst_coach']

// PostgREST reports a missing table as "Could not find the table ... in the
// schema cache"; raw Postgres says "relation ... does not exist". Match both.
function isMissingTable(msg: string | undefined): boolean {
  if (!msg) return false
  return /fitness_tests/.test(msg) && /(does not exist|schema cache|could not find the table)/i.test(msg)
}

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function auth() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return { error: 'Authentication required', status: 401 as const }
  const { data: profile } = await supabase
    .from('user_profiles').select('role').eq('user_id', user.id).single()
  return { user, role: profile?.role || '' }
}

/**
 * GET /api/fitness-tests?playerId=X   → a player's fitness tests (newest first)
 * Visible to the player themselves + physio/admin/data_admin/coaches.
 */
export async function GET(request: NextRequest) {
  try {
    const a = await auth()
    if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status })
    const sa = admin()
    if (!sa) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })

    const playerId = request.nextUrl.searchParams.get('playerId')
    if (!playerId) return NextResponse.json({ error: 'playerId is required' }, { status: 400 })

    const isSelf = playerId === a.user.id
    if (!isSelf && !VIEW_ROLES.includes(a.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }

    // Graceful before the migration is applied.
    const { data, error } = await sa
      .from('fitness_tests')
      .select('id, player_id, test_date, score, test_type, raw_value, raw_unit, season_year, notes, recorded_by, created_at')
      .eq('player_id', playerId)
      .order('test_date', { ascending: false })
    if (error) {
      if (isMissingTable(error.message)) {
        return NextResponse.json({ tests: [], migrationRequired: true })
      }
      throw error
    }
    return NextResponse.json({ tests: data || [], canEdit: WRITE_ROLES.includes(a.role) })
  } catch (e: any) {
    console.error('[fitness-tests GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/fitness-tests   { player_id, score, test_date?, test_type?, raw_value?, raw_unit?, notes? }
 * Physio/admin/data_admin only. Records a dated 0-100 fitness score.
 */
export async function POST(request: NextRequest) {
  try {
    const a = await auth()
    if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status })
    if (!WRITE_ROLES.includes(a.role)) {
      return NextResponse.json({ error: 'Only the physio, S&C coach or an admin can record fitness tests' }, { status: 403 })
    }
    const sa = admin()
    if (!sa) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })

    const body = await request.json().catch(() => ({}))
    const player_id = String(body.player_id || '').trim()
    const score = Number(body.score)
    if (!player_id) return NextResponse.json({ error: 'player_id is required' }, { status: 400 })
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      return NextResponse.json({ error: 'score must be a number between 0 and 100' }, { status: 400 })
    }
    const test_date = (body.test_date && /^\d{4}-\d{2}-\d{2}$/.test(body.test_date))
      ? body.test_date
      : new Date().toISOString().slice(0, 10)

    // Derive the season the test belongs to from its date.
    const { data: club } = await sa.from('club_settings').select('season_start_month').limit(1).maybeSingle()
    const season_year = seasonYearOfDate(club?.season_start_month || null, test_date)

    const row = {
      player_id,
      score: Math.round(score),
      test_date,
      test_type: body.test_type ? String(body.test_type).slice(0, 40) : null,
      raw_value: Number.isFinite(Number(body.raw_value)) ? Number(body.raw_value) : null,
      raw_unit: body.raw_unit ? String(body.raw_unit).slice(0, 20) : null,
      notes: body.notes ? String(body.notes).slice(0, 500) : null,
      season_year,
      recorded_by: a.user.id,
    }

    const { data, error } = await sa.from('fitness_tests').insert(row).select().single()
    if (error) {
      if (isMissingTable(error.message)) {
        return NextResponse.json({ error: 'Fitness tests need migration 080. Run it, then try again.', migrationRequired: true }, { status: 400 })
      }
      throw error
    }

    // Notify the player their fitness score was recorded.
    try {
      await sa.from('notifications').insert({
        user_id: player_id,
        type: 'info',
        title: 'Fitness score recorded',
        message: `Your fitness level was recorded as ${row.score}/100 (${test_date}).`,
        reference_type: 'fitness_test',
        reference_id: data.id,
      })
    } catch { /* notifications are best-effort */ }

    return NextResponse.json({ test: data }, { status: 201 })
  } catch (e: any) {
    console.error('[fitness-tests POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/fitness-tests?id=X   → remove a test (physio/admin/data_admin).
 */
export async function DELETE(request: NextRequest) {
  try {
    const a = await auth()
    if ('error' in a) return NextResponse.json({ error: a.error }, { status: a.status })
    if (!WRITE_ROLES.includes(a.role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
    }
    const sa = admin()
    if (!sa) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    const id = request.nextUrl.searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
    const { error } = await sa.from('fitness_tests').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (e: any) {
    console.error('[fitness-tests DELETE]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
