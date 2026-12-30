import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'
import { getCoachSquadKeys } from '@/lib/squadCoaches'
import { db } from '@/lib/db-helpers'

export const dynamic = 'force-dynamic'

const COACH_ROLES = ['coach', 'asst_coach']
const MANAGER_ROLES = ['admin', 'data_admin']

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Server configuration error')
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// PATCH — decide on a request. Body: { action: 'accept' | 'reject' | 'cancel' }.
//  accept/reject: a manager, or a coach of the TARGET squad.
//  cancel: the requester, or a manager.
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
    if (authError || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
    if (!profile) return NextResponse.json({ error: 'Profile not found' }, { status: 403 })

    const body = await request.json()
    const { action } = body
    if (!['accept', 'reject', 'cancel'].includes(action)) {
      return NextResponse.json({ error: 'action must be accept, reject or cancel' }, { status: 400 })
    }

    const supabaseAdmin = admin()
    const { data: req, error: reqErr } = await supabaseAdmin
      .from('squad_move_requests')
      .select('*')
      .eq('id', params.id)
      .single()
    if (reqErr || !req) return NextResponse.json({ error: 'Request not found' }, { status: 404 })
    if (req.status !== 'pending') return NextResponse.json({ error: `This request was already ${req.status}.` }, { status: 409 })

    // Only coaches act on moves — admins assign coaches to squads but do not
    // approve/cancel moves.
    if (!COACH_ROLES.includes(profile.role)) {
      return NextResponse.json({ error: 'Only coaches can act on squad move requests.' }, { status: 403 })
    }

    if (action === 'cancel') {
      if (req.requested_by !== authUser.id) {
        return NextResponse.json({ error: 'Only the coach who made the request can cancel it.' }, { status: 403 })
      }
    } else {
      // accept / reject — a coach of the receiving squad.
      const keys = (await getCoachSquadKeys(supabaseAdmin, authUser.id)) || new Set<string>()
      if (!keys.has(`${req.to_age_group}:${req.to_gender}`)) {
        return NextResponse.json({ error: 'Only the coach of the receiving squad can decide this.' }, { status: 403 })
      }
    }

    const newStatus = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled'

    // Guardian sign-off: accepting a MINOR's move up requires the accepting
    // coach to attest that written guardian approval is on file.
    let guardianFields: any = null
    if (action === 'accept' && req.is_minor_move) {
      const guardian_approved = body.guardian_approved === true
      const guardian_note = typeof body.guardian_note === 'string' ? body.guardian_note.trim().slice(0, 500) : ''
      if (!guardian_approved) {
        return NextResponse.json({ error: 'This is a minor moving up an age group. Confirm that written guardian approval is on file before accepting.', guardianRequired: true }, { status: 400 })
      }
      guardianFields = { guardian_approved: true, guardian_note: guardian_note || null }
    }

    // On accept, move the player into the target squad.
    if (action === 'accept') {
      const { error: upErr } = await supabaseAdmin
        .from('players')
        .update({ squad_age_group: req.to_age_group, squad_gender: req.to_gender })
        .eq('user_id', req.player_user_id)
      if (upErr) throw upErr
    }

    const statusUpdate: any = { status: newStatus, decided_by: authUser.id, decided_at: new Date().toISOString(), ...(guardianFields || {}) }
    let statusErr: any = null
    {
      const r = await supabaseAdmin.from('squad_move_requests').update(statusUpdate).eq('id', params.id).eq('status', 'pending')
      statusErr = r.error
      // If the guardian columns aren't there yet (migration 076 not run), still
      // record the decision without them.
      if (statusErr && guardianFields && (statusErr.code === '42703' || statusErr.code === 'PGRST204' || /column .* does not exist|could not find the .* column/i.test(statusErr.message || ''))) {
        const { guardian_approved, guardian_note, ...core } = statusUpdate
        const r2 = await supabaseAdmin.from('squad_move_requests').update(core).eq('id', params.id).eq('status', 'pending')
        statusErr = r2.error
      }
    }
    if (statusErr) throw statusErr

    // Notify the requester of the outcome (not when they cancelled it themselves).
    try {
      if (action !== 'cancel' || req.requested_by !== authUser.id) {
        const { data: playerProfile } = await supabaseAdmin.from('user_profiles').select('name').eq('user_id', req.player_user_id).single()
        const targetName = squadName(req.to_age_group, req.to_gender)
        const verb = action === 'accept' ? 'accepted' : action === 'reject' ? 'rejected' : 'cancelled'
        await db.createNotification({
          user_id: req.requested_by,
          title: `Squad move ${verb}`,
          message: `Your request to move ${playerProfile?.name || 'the player'} into ${targetName} was ${verb}.`,
          type: action === 'accept' ? 'success' : 'info',
          action_url: '/squads',
          reference_id: req.id,
          reference_type: 'squad_move',
        })
      }
    } catch (nErr) {
      console.error('[squad-moves PATCH] notify failed:', nErr)
    }

    return NextResponse.json({ success: true, status: newStatus })
  } catch (e: any) {
    console.error('[squad-moves PATCH]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE — dismiss (remove) a FINISHED request so it stops cluttering the list.
//  The requester can dismiss their own; a manager can dismiss any. A still-
//  pending request must be cancelled first (so the other side is notified).
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()
    if (authError || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
    if (!profile) return NextResponse.json({ error: 'Profile not found' }, { status: 403 })

    const supabaseAdmin = admin()
    const { data: req, error: reqErr } = await supabaseAdmin
      .from('squad_move_requests')
      .select('requested_by, status')
      .eq('id', params.id)
      .single()
    if (reqErr || !req) return NextResponse.json({ error: 'Request not found' }, { status: 404 })

    if (req.status === 'pending') {
      return NextResponse.json({ error: 'Cancel this request before dismissing it.' }, { status: 409 })
    }

    const isManager = MANAGER_ROLES.includes(profile.role)
    if (!isManager && req.requested_by !== authUser.id) {
      return NextResponse.json({ error: 'You can only dismiss your own requests.' }, { status: 403 })
    }

    const { error: delErr } = await supabaseAdmin.from('squad_move_requests').delete().eq('id', params.id)
    if (delErr) throw delErr
    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[squad-moves DELETE]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
