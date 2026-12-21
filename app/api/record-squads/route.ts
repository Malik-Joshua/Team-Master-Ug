import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { getSquadsForRecords, setRecordSquads, RecordType } from '@/lib/recordSquads'
import { getCoachSquadKeys } from '@/lib/squadCoaches'

export const dynamic = 'force-dynamic'

const RECORD_TYPES = ['training', 'gym', 'match']
const EDITOR_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach']

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Server configuration error')
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// GET /api/record-squads?type=training&ids=a,b,c
//   → { squads: { [recordId]: [{ageGroup, gender, name}] } }
//   Also returns mySquadKeys for the caller so the UI can pre-filter coaches.
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error } = await supabase.auth.getUser()
    if (error || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') || ''
    if (!RECORD_TYPES.includes(type)) return NextResponse.json({ error: 'Invalid record type' }, { status: 400 })
    const ids = (searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean)

    const supabaseAdmin = admin()
    const squads = await getSquadsForRecords(supabaseAdmin, type as RecordType, ids)
    const myKeys = (await getCoachSquadKeys(supabaseAdmin, authUser.id)) || new Set<string>()
    return NextResponse.json({ squads, mySquadKeys: [...myKeys] })
  } catch (e: any) {
    console.error('[record-squads GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST { type, record_id, squads: ["Senior:male", ...] } — set a record's squads.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error } = await supabase.auth.getUser()
    if (error || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
    if (!profile || !EDITOR_ROLES.includes(profile.role)) {
      return NextResponse.json({ error: 'You do not have permission to set squads' }, { status: 403 })
    }

    const body = await request.json()
    const type = String(body.type || '')
    const record_id = String(body.record_id || '')
    if (!RECORD_TYPES.includes(type) || !record_id) {
      return NextResponse.json({ error: 'A valid type and record_id are required' }, { status: 400 })
    }

    const result = await setRecordSquads(admin(), type as RecordType, record_id, body.squads)
    if ((result as any).migrationRequired) {
      return NextResponse.json({ error: 'Run migration 069_record_squads.sql first.', migrationRequired: true }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[record-squads POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
