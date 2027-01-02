import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse, logAudit } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

const TYPES = ['committee', 'board', 'agm', 'general', 'other']
const STATUSES = ['scheduled', 'held', 'cancelled']

// GET — meetings, upcoming first. Each row carries lightweight counts.
export async function GET() {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const { data, error } = await ctx.admin!.from('club_meetings').select('*')
    .order('scheduled_at', { ascending: false, nullsFirst: false })
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  // Open action-item counts per meeting (so the list can flag outstanding work).
  const ids = (data || []).map((m: any) => m.id)
  const openByMeeting: Record<string, number> = {}
  if (ids.length) {
    const { data: acts } = await ctx.admin!.from('club_action_items')
      .select('meeting_id, status').in('meeting_id', ids)
    for (const a of acts || []) {
      if (a.meeting_id && (a.status === 'open' || a.status === 'in_progress')) {
        openByMeeting[a.meeting_id] = (openByMeeting[a.meeting_id] || 0) + 1
      }
    }
  }
  const meetings = (data || []).map((m: any) => ({ ...m, open_actions: openByMeeting[m.id] || 0 }))
  return NextResponse.json({ meetings })
}

// POST — schedule a meeting.
export async function POST(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const title = String(body.title || '').trim()
  if (!title) return NextResponse.json({ error: 'A title is required' }, { status: 400 })
  const meeting_type = TYPES.includes(body.meeting_type) ? body.meeting_type : 'committee'

  const { data, error } = await ctx.admin!.from('club_meetings').insert({
    title, meeting_type,
    scheduled_at: body.scheduled_at || null,
    location: body.location || null,
    status: 'scheduled',
    created_by: ctx.authUser.id,
  }).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create',
    entity_type: 'meeting', entity_id: data.id, entity_label: title, detail: meeting_type,
  })
  return NextResponse.json({ meeting: data }, { status: 201 })
}

// PATCH — update a meeting (details / status / minutes). Body: { id, ... }.
export async function PATCH(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const id = String(body.id || '')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  const patch: any = {}
  if (typeof body.title === 'string') patch.title = body.title.trim()
  if (TYPES.includes(body.meeting_type)) patch.meeting_type = body.meeting_type
  if (body.scheduled_at !== undefined) patch.scheduled_at = body.scheduled_at || null
  if (typeof body.location === 'string') patch.location = body.location
  if (STATUSES.includes(body.status)) patch.status = body.status
  if (typeof body.minutes === 'string') patch.minutes = body.minutes
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { data, error } = await ctx.admin!.from('club_meetings').update(patch).eq('id', id).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name,
    action: body.status ? 'status' : 'edit',
    entity_type: 'meeting', entity_id: id, entity_label: data?.title || null,
    detail: body.status ? `→ ${body.status}` : (body.minutes !== undefined ? 'minutes' : null),
  })
  return NextResponse.json({ meeting: data })
}

// DELETE — ?id= (cascades to agenda/attendees; resolutions/actions unlinked).
export async function DELETE(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const id = req.nextUrl.searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { data: existing } = await ctx.admin!.from('club_meetings').select('title').eq('id', id).single()
  const { error } = await ctx.admin!.from('club_meetings').delete().eq('id', id)
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'delete',
    entity_type: 'meeting', entity_id: id, entity_label: existing?.title || null,
  })
  return NextResponse.json({ ok: true })
}
