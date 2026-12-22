import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { setRecordSquads, parseSquadKeys } from '@/lib/recordSquads'
import { getPlayersInSquads, getCoachesForSquad } from '@/lib/squadCoaches'
import { squadName } from '@/lib/squads'

export const dynamic = 'force-dynamic'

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

    if (!profile || !['coach', 'asst_coach', 'data_admin'].includes(profile.role)) {
      return NextResponse.json(
        { error: 'Only coaches, assistant coaches, and team managers can create training sessions' },
        { status: 403 }
      )
    }

    const body = await request.json()
    const { session_date, session_time, session_end_time, location, description } = body

    if (!session_date || !/^\d{4}-\d{2}-\d{2}$/.test(session_date)) {
      return NextResponse.json({ error: 'A valid training date is required' }, { status: 400 })
    }
    if (!session_time || !session_end_time) {
      return NextResponse.json({ error: 'Start time and finish time are required' }, { status: 400 })
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(session_time) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(session_end_time)) {
      return NextResponse.json({ error: 'Start time and finish time must be valid times' }, { status: 400 })
    }
    if (session_end_time <= session_time) {
      return NextResponse.json({ error: 'Finish time must be later than start time' }, { status: 400 })
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }

    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })

    const { data: latestSession, error: numberError } = await supabaseAdmin
      .from('training_sessions')
      .select('session_number')
      .order('session_number', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (numberError) {
      return NextResponse.json(
        { error: `Failed to determine the next session number: ${numberError.message}` },
        { status: 500 }
      )
    }

    const { data: newSession, error: insertError } = await supabaseAdmin
      .from('training_sessions')
      .insert({
        session_number: (latestSession?.session_number || 0) + 1,
        session_date,
        session_time,
        session_end_time,
        location: location?.trim() || null,
        description: description?.trim() || null,
        coach_id: authUser.id,
      })
      .select()
      .single()

    if (insertError) {
      return NextResponse.json(
        { error: `Failed to create training session: ${insertError.message}` },
        { status: 500 }
      )
    }

    // Tag the session with the squad(s) it concerns. Non-fatal: the session is
    // already created, so a squad-tag failure shouldn't lose it.
    let squadWarning: string | undefined
    try {
      const res = await setRecordSquads(supabaseAdmin, 'training', newSession.id, body.squads)
      if ((res as any).migrationRequired) squadWarning = 'Session saved, but squads were not tagged — run migration 069_record_squads.sql.'
    } catch (e: any) {
      console.error('[training sessions] squad tag failed:', e)
      squadWarning = 'Session saved, but its squad tags could not be set.'
    }

    // Notify the players concerned (and the squad's coaches) — server-side with
    // the service role, so it actually works (the client has no service key).
    // Scoped to the tagged squad(s); falls back to all players when untagged.
    try {
      const squadRows = parseSquadKeys(body.squads)
      const squadKeys = squadRows.map((s) => `${s.age_group}:${s.gender}`)
      let recipientIds: string[] = []
      if (squadKeys.length > 0) {
        const playerIds = await getPlayersInSquads(supabaseAdmin, squadKeys)
        const coachIdLists = await Promise.all(squadRows.map((s) => getCoachesForSquad(supabaseAdmin, s.age_group, s.gender)))
        recipientIds = Array.from(new Set([...playerIds, ...coachIdLists.flat()]))
      } else {
        const { data: allPlayers } = await supabaseAdmin.from('user_profiles').select('user_id').eq('role', 'player')
        recipientIds = (allPlayers || []).map((p: any) => p.user_id)
      }
      recipientIds = recipientIds.filter((id) => id && id !== authUser.id)

      if (recipientIds.length > 0) {
        const squadLabel = squadKeys.length > 0
          ? squadRows.map((s) => squadName(s.age_group as any, s.gender as any)).filter(Boolean).join(', ')
          : null
        const when = new Date(session_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        const rows = recipientIds.map((uid) => ({
          user_id: uid,
          title: 'New training session',
          message: `A training session has been scheduled for ${when}${squadLabel ? ` (${squadLabel})` : ''}${location ? ` at ${location}` : ''}.`,
          type: 'info',
          action_url: '/training',
          reference_id: newSession.id,
          reference_type: 'training_session',
        }))
        const { error: notifErr } = await supabaseAdmin.from('notifications').insert(rows)
        if (notifErr) console.error('[training sessions] notify failed:', notifErr)
      }
    } catch (e) {
      console.error('[training sessions] notify error:', e)
    }

    return NextResponse.json({ success: true, session: newSession, squadWarning }, { status: 201 })
  } catch (error: any) {
    console.error('Create training session error:', error)
    return NextResponse.json(
      { error: error.message || 'An unexpected error occurred' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()

    if (authError || !authUser) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('user_id', authUser.id)
      .single()

    if (!profile || !['admin', 'coach', 'asst_coach'].includes(profile.role)) {
      return NextResponse.json(
        { error: 'Only admins and coaches can delete training sessions' },
        { status: 403 }
      )
    }

    const { searchParams } = new URL(request.url)
    const sessionId = searchParams.get('session_id')

    if (!sessionId) {
      return NextResponse.json(
        { error: 'session_id is required' },
        { status: 400 }
      )
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json(
        { error: 'Server configuration error' },
        { status: 500 }
      )
    }

    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })

    const { data: session, error: fetchError } = await supabaseAdmin
      .from('training_sessions')
      .select('id, coach_id')
      .eq('id', sessionId)
      .single()

    if (fetchError || !session) {
      return NextResponse.json(
        { error: 'Training session not found' },
        { status: 404 }
      )
    }

    // Same ownership rule for both — an assistant coach can only delete
    // their own sessions, not the Head Coach's (and vice versa). Only
    // admins can delete any session regardless of who created it.
    if ((profile.role === 'coach' || profile.role === 'asst_coach') && session.coach_id !== authUser.id) {
      return NextResponse.json(
        { error: 'Coaches can only delete their own training sessions' },
        { status: 403 }
      )
    }

    await supabaseAdmin
      .from('training_attendance')
      .delete()
      .eq('session_id', sessionId)

    const { error: deleteError } = await supabaseAdmin
      .from('training_sessions')
      .delete()
      .eq('id', sessionId)

    if (deleteError) {
      return NextResponse.json(
        { error: `Failed to delete training session: ${deleteError.message}` },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Delete training session error:', error)
    return NextResponse.json(
      { error: error.message || 'An unexpected error occurred' },
      { status: 500 }
    )
  }
}
