import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse, logAudit } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

// GET — full meeting detail: the meeting + agenda items + attendees +
// resolutions + action items.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const id = params.id
  const { admin } = ctx

  const { data: meeting, error } = await admin!.from('club_meetings').select('*').eq('id', id).single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); return NextResponse.json({ error: 'Not found' }, { status: 404 }) }

  const [agenda, attendees, resolutions, actions] = await Promise.all([
    admin!.from('club_meeting_agenda_items').select('*').eq('meeting_id', id).order('position', { ascending: true }),
    admin!.from('club_meeting_attendees').select('*').eq('meeting_id', id).order('name', { ascending: true }),
    admin!.from('club_resolutions').select('*').eq('meeting_id', id).order('created_at', { ascending: true }),
    admin!.from('club_action_items').select('*').eq('meeting_id', id).order('created_at', { ascending: true }),
  ])

  return NextResponse.json({
    meeting,
    agenda: agenda.data || [],
    attendees: attendees.data || [],
    resolutions: resolutions.data || [],
    actions: actions.data || [],
  })
}

// POST — add a sub-item. Body: { kind: 'agenda'|'attendee'|'resolution'|'action', ... }
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const meeting_id = params.id
  const body = await req.json()
  const kind = body.kind
  const { admin } = ctx

  try {
    if (kind === 'agenda') {
      const title = String(body.title || '').trim()
      if (!title) return NextResponse.json({ error: 'Agenda item title required' }, { status: 400 })
      const { data: last } = await admin!.from('club_meeting_agenda_items')
        .select('position').eq('meeting_id', meeting_id).order('position', { ascending: false }).limit(1).maybeSingle()
      const { data, error } = await admin!.from('club_meeting_agenda_items')
        .insert({ meeting_id, title, notes: body.notes || null, position: (last?.position ?? 0) + 1 }).select().single()
      if (error) throw error
      await logAudit(admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create', entity_type: 'agenda_item', entity_id: data.id, entity_label: title })
      return NextResponse.json({ item: data }, { status: 201 })
    }
    if (kind === 'attendee') {
      const name = String(body.name || '').trim()
      if (!name) return NextResponse.json({ error: 'Attendee name required' }, { status: 400 })
      const { data, error } = await admin!.from('club_meeting_attendees')
        .insert({ meeting_id, name, user_id: body.user_id || null, present: !!body.present }).select().single()
      if (error) throw error
      return NextResponse.json({ item: data }, { status: 201 })
    }
    if (kind === 'resolution') {
      const title = String(body.title || '').trim()
      if (!title) return NextResponse.json({ error: 'Resolution title required' }, { status: 400 })
      const { data, error } = await admin!.from('club_resolutions')
        .insert({ meeting_id, title, detail: body.detail || null, passed: body.passed !== false, decided_at: body.decided_at || null, created_by: ctx.authUser.id }).select().single()
      if (error) throw error
      await logAudit(admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create', entity_type: 'resolution', entity_id: data.id, entity_label: title })
      return NextResponse.json({ item: data }, { status: 201 })
    }
    if (kind === 'action') {
      const description = String(body.description || '').trim()
      if (!description) return NextResponse.json({ error: 'Action description required' }, { status: 400 })
      const { data, error } = await admin!.from('club_action_items')
        .insert({ meeting_id, description, assignee_name: body.assignee_name || null, assigned_to: body.assigned_to || null, due_date: body.due_date || null, status: 'open', created_by: ctx.authUser.id }).select().single()
      if (error) throw error
      await logAudit(admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create', entity_type: 'action_item', entity_id: data.id, entity_label: description.slice(0, 80) })
      return NextResponse.json({ item: data }, { status: 201 })
    }
    return NextResponse.json({ error: 'Unknown kind' }, { status: 400 })
  } catch (e: any) {
    if (isMissingTable(e)) return migrationNeededResponse()
    console.error('[meetings/[id] POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// PATCH — update a sub-item. Body: { kind, itemId, ...fields }.
export async function PATCH(req: NextRequest, { params: _params }: { params: { id: string } }) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const { kind, itemId } = body
  const { admin } = ctx
  if (!itemId) return NextResponse.json({ error: 'itemId required' }, { status: 400 })

  try {
    if (kind === 'attendee') {
      const { data, error } = await admin!.from('club_meeting_attendees').update({ present: !!body.present }).eq('id', itemId).select().single()
      if (error) throw error
      return NextResponse.json({ item: data })
    }
    if (kind === 'action') {
      const patch: any = {}
      if (['open', 'in_progress', 'done', 'cancelled'].includes(body.status)) {
        patch.status = body.status
        patch.completed_at = body.status === 'done' ? new Date().toISOString() : null
      }
      if (typeof body.description === 'string') patch.description = body.description
      if (body.due_date !== undefined) patch.due_date = body.due_date || null
      if (typeof body.assignee_name === 'string') patch.assignee_name = body.assignee_name
      const { data, error } = await admin!.from('club_action_items').update(patch).eq('id', itemId).select().single()
      if (error) throw error
      await logAudit(admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: body.status ? 'status' : 'edit', entity_type: 'action_item', entity_id: itemId, entity_label: data?.description?.slice(0, 80) || null, detail: body.status ? `→ ${body.status}` : null })
      return NextResponse.json({ item: data })
    }
    if (kind === 'agenda') {
      const patch: any = {}
      if (typeof body.title === 'string') patch.title = body.title
      if (typeof body.notes === 'string') patch.notes = body.notes
      const { data, error } = await admin!.from('club_meeting_agenda_items').update(patch).eq('id', itemId).select().single()
      if (error) throw error
      return NextResponse.json({ item: data })
    }
    return NextResponse.json({ error: 'Unknown kind' }, { status: 400 })
  } catch (e: any) {
    if (isMissingTable(e)) return migrationNeededResponse()
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE — remove a sub-item. ?kind=&itemId=
export async function DELETE(req: NextRequest, { params: _params }: { params: { id: string } }) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const kind = req.nextUrl.searchParams.get('kind') || ''
  const itemId = req.nextUrl.searchParams.get('itemId') || ''
  if (!itemId) return NextResponse.json({ error: 'itemId required' }, { status: 400 })
  const table = kind === 'agenda' ? 'club_meeting_agenda_items'
    : kind === 'attendee' ? 'club_meeting_attendees'
    : kind === 'resolution' ? 'club_resolutions'
    : kind === 'action' ? 'club_action_items' : ''
  if (!table) return NextResponse.json({ error: 'Unknown kind' }, { status: 400 })
  const { error } = await ctx.admin!.from(table).delete().eq('id', itemId)
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  return NextResponse.json({ ok: true })
}
