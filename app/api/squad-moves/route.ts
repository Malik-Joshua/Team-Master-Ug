import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'
import { getCoachSquadKeys, getCoachesForSquad, getPlayerEffectiveSquad } from '@/lib/squadCoaches'
import { db } from '@/lib/db-helpers'

export const dynamic = 'force-dynamic'

const AGE_GROUPS = ['U13', 'U15', 'U17', 'U19', 'Senior']
const MANAGER_ROLES = ['admin', 'data_admin']
const COACH_ROLES = ['coach', 'asst_coach']

const isMissingTable = (e: any) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /schema cache|could not find the table/i.test(e.message || ''))

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Server configuration error')
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function authed(supabase: any) {
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile) return { error: NextResponse.json({ error: 'Profile not found' }, { status: 403 }) }
  return { authUser, profile }
}

// GET — requests relevant to the caller.
//  admin/data_admin: every pending request.
//  coach/asst_coach: incoming (into a squad they coach) + their own outgoing.
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { error, authUser, profile } = await authed(supabase) as any
    if (error) return error

    const supabaseAdmin = admin()
    const { data: rows, error: rowsErr } = await supabaseAdmin
      .from('squad_move_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200)
    if (rowsErr) {
      if (isMissingTable(rowsErr)) return NextResponse.json({ incoming: [], outgoing: [] })
      throw rowsErr
    }

    // Resolve names for players + requesters.
    const ids = Array.from(new Set((rows || []).flatMap((r: any) => [r.player_user_id, r.requested_by]).filter(Boolean)))
    const nameById: Record<string, string> = {}
    if (ids.length) {
      const { data: people } = await supabaseAdmin.from('user_profiles').select('user_id, name').in('user_id', ids)
      for (const p of people || []) nameById[p.user_id] = p.name
    }
    const shape = (r: any) => ({
      id: r.id,
      player_user_id: r.player_user_id,
      player_name: nameById[r.player_user_id] || 'Unknown',
      from_squad: squadName(r.from_age_group, r.from_gender),
      to_squad: squadName(r.to_age_group, r.to_gender),
      to_age_group: r.to_age_group,
      to_gender: r.to_gender,
      status: r.status,
      note: r.note,
      requested_by_name: nameById[r.requested_by] || 'Unknown',
      requested_by: r.requested_by,
      created_at: r.created_at,
    })

    if (MANAGER_ROLES.includes(profile.role)) {
      const pending = (rows || []).filter((r: any) => r.status === 'pending').map(shape)
      const recent = (rows || []).filter((r: any) => r.status !== 'pending').slice(0, 20).map(shape)
      return NextResponse.json({ incoming: pending, outgoing: recent, isManager: true })
    }

    // Coach: incoming into their squads + their own outgoing.
    const keys = (await getCoachSquadKeys(supabaseAdmin, authUser.id)) || new Set<string>()
    const incoming = (rows || [])
      .filter((r: any) => r.status === 'pending' && keys.has(`${r.to_age_group}:${r.to_gender}`))
      .map(shape)
    const outgoing = (rows || [])
      .filter((r: any) => r.requested_by === authUser.id)
      .slice(0, 20)
      .map(shape)
    return NextResponse.json({ incoming, outgoing, isManager: false })
  } catch (e: any) {
    console.error('[squad-moves GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — request a move. Body: { player_user_id, to_age_group, to_gender, note? }
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { error, authUser, profile } = await authed(supabase) as any
    if (error) return error

    const body = await request.json()
    const player_user_id = body.player_user_id
    const to_age_group = String(body.to_age_group || '')
    const to_gender = String(body.to_gender || '')
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null
    if (!player_user_id || !AGE_GROUPS.includes(to_age_group) || !['male', 'female'].includes(to_gender)) {
      return NextResponse.json({ error: 'player_user_id, a valid target age_group and gender are required' }, { status: 400 })
    }

    const supabaseAdmin = admin()
    const current = await getPlayerEffectiveSquad(supabaseAdmin, player_user_id)

    // Already in the target squad?
    if (current.ageGroup === to_age_group && current.gender === to_gender) {
      return NextResponse.json({ error: 'That player is already in this squad.' }, { status: 400 })
    }

    // Authorise: only a coach/asst_coach may request a move, and only for a
    // player who is currently in one of the squads they coach. Admins assign
    // coaches to squads but do not request/approve moves.
    if (!COACH_ROLES.includes(profile.role)) {
      return NextResponse.json({ error: 'Only coaches can request squad moves.' }, { status: 403 })
    }
    const keys = (await getCoachSquadKeys(supabaseAdmin, authUser.id)) || new Set<string>()
    const coachSquads = [...keys].map((k) => { const [ag, g] = k.split(':'); return { ag, g } })
    // Same gender-forgiving match as the roster: a coach manages players in
    // their age group, including ones whose gender isn't set yet.
    const canManage = !!current.ageGroup && coachSquads.some((cs) => cs.ag === current.ageGroup && (current.gender == null || current.gender === cs.g))
    if (!canManage) {
      return NextResponse.json({ error: "You can only move players who are in a squad you coach." }, { status: 403 })
    }

    // The receiving squad must have a coach to accept/reject the request —
    // admins no longer act on moves, so a coachless target would strand it.
    const targetCoaches = await getCoachesForSquad(supabaseAdmin, to_age_group, to_gender)
    if (targetCoaches.length === 0) {
      return NextResponse.json({ error: 'That squad has no coach yet. Ask an admin to assign one before moving a player in.' }, { status: 409 })
    }

    const { data: created, error: insErr } = await supabaseAdmin
      .from('squad_move_requests')
      .insert({
        player_user_id,
        from_age_group: current.ageGroup,
        from_gender: current.gender,
        to_age_group,
        to_gender,
        requested_by: authUser.id,
        note,
      })
      .select()
      .single()
    if (insErr) {
      if (isMissingTable(insErr)) {
        return NextResponse.json({ error: 'Run migration 068_squad_membership_moves.sql first.', migrationRequired: true }, { status: 500 })
      }
      if (insErr.code === '23505') {
        return NextResponse.json({ error: 'There is already a pending move request for this player.' }, { status: 409 })
      }
      throw insErr
    }

    // Notify the receiving squad's coach(es) — guaranteed to exist (checked above).
    try {
      const { data: playerProfile } = await supabaseAdmin.from('user_profiles').select('name').eq('user_id', player_user_id).single()
      const targetName = squadName(to_age_group as any, to_gender as any)
      const payload = {
        title: 'Squad move request',
        message: `${profile.role === 'asst_coach' ? 'An assistant coach' : 'A coach'} wants to move ${playerProfile?.name || 'a player'} into ${targetName}. Review to accept or reject.`,
        type: 'info' as const,
        action_url: '/squads',
        reference_id: created.id,
        reference_type: 'squad_move',
      }
      await Promise.all(targetCoaches.map((uid) => db.createNotification({ user_id: uid, ...payload })))
    } catch (nErr) {
      console.error('[squad-moves POST] notify failed:', nErr)
    }

    return NextResponse.json({ request: created })
  } catch (e: any) {
    console.error('[squad-moves POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
