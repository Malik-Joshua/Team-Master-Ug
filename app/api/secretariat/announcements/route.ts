import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse, logAudit } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

const AUDIENCES = ['club_wide', 'players', 'staff', 'coaches', 'committee', 'federation']
const CATEGORIES = ['announcement', 'notification', 'correspondence', 'federation', 'meeting_invite']

// GET — list communications (newest first; pinned first). ?archived=1 includes archived.
export async function GET(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const includeArchived = req.nextUrl.searchParams.get('archived') === '1'

  let q = ctx.admin!.from('club_announcements').select('*')
  if (!includeArchived) q = q.is('archived_at', null)
  const { data, error } = await q.order('pinned', { ascending: false }).order('created_at', { ascending: false })
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  return NextResponse.json({ announcements: data || [] })
}

// POST — create a communication.
export async function POST(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const title = String(body.title || '').trim()
  const audience = AUDIENCES.includes(body.audience) ? body.audience : 'club_wide'
  const category = CATEGORIES.includes(body.category) ? body.category : 'announcement'
  if (!title) return NextResponse.json({ error: 'A title is required' }, { status: 400 })

  const { data, error } = await ctx.admin!.from('club_announcements').insert({
    title, body: String(body.body || ''), audience, category,
    pinned: !!body.pinned, created_by: ctx.authUser.id,
  }).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create',
    entity_type: 'announcement', entity_id: data.id, entity_label: title,
    detail: `${category} → ${audience}`,
  })
  return NextResponse.json({ announcement: data }, { status: 201 })
}

// PATCH — edit / pin / archive. Body: { id, ...fields } or { id, archived:true }.
export async function PATCH(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const id = String(body.id || '')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  const patch: any = {}
  if (body.archived === true) patch.archived_at = new Date().toISOString()
  if (body.archived === false) patch.archived_at = null
  if (typeof body.pinned === 'boolean') patch.pinned = body.pinned
  if (typeof body.title === 'string') patch.title = body.title.trim()
  if (typeof body.body === 'string') patch.body = body.body
  if (AUDIENCES.includes(body.audience)) patch.audience = body.audience
  if (CATEGORIES.includes(body.category)) patch.category = body.category
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { data, error } = await ctx.admin!.from('club_announcements').update(patch).eq('id', id).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name,
    action: body.archived === true ? 'archive' : 'edit',
    entity_type: 'announcement', entity_id: id, entity_label: data?.title || null,
  })
  return NextResponse.json({ announcement: data })
}

// DELETE — remove a communication. ?id=
export async function DELETE(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const id = req.nextUrl.searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { data: existing } = await ctx.admin!.from('club_announcements').select('title').eq('id', id).single()
  const { error } = await ctx.admin!.from('club_announcements').delete().eq('id', id)
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'delete',
    entity_type: 'announcement', entity_id: id, entity_label: existing?.title || null,
  })
  return NextResponse.json({ ok: true })
}
