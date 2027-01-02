import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse, logAudit } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

const CATEGORIES = ['registration', 'insurance', 'safeguarding', 'federation', 'license', 'tax', 'other']
const STATUSES = ['pending', 'submitted', 'approved', 'waived']

// GET — compliance items, soonest due first. Adds a derived `overdue` flag.
export async function GET() {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const { data, error } = await ctx.admin!.from('club_compliance_items')
    .select('*').order('due_date', { ascending: true, nullsFirst: false })
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  const today = new Date().toISOString().slice(0, 10)
  const items = (data || []).map((r: any) => ({
    ...r,
    overdue: r.status === 'pending' && r.due_date != null && r.due_date < today,
  }))
  return NextResponse.json({ items })
}

// POST — add a compliance requirement.
export async function POST(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const title = String(body.title || '').trim()
  if (!title) return NextResponse.json({ error: 'A title is required' }, { status: 400 })
  const category = CATEGORIES.includes(body.category) ? body.category : 'other'

  const { data, error } = await ctx.admin!.from('club_compliance_items').insert({
    title, category,
    due_date: body.due_date || null,
    responsible: body.responsible || null,
    notes: body.notes || null,
    status: 'pending',
    created_by: ctx.authUser.id,
  }).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create',
    entity_type: 'compliance', entity_id: data.id, entity_label: title, detail: category,
  })
  return NextResponse.json({ item: data }, { status: 201 })
}

// PATCH — update fields or status.
export async function PATCH(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const id = String(body.id || '')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  const patch: any = {}
  if (typeof body.title === 'string') patch.title = body.title.trim()
  if (CATEGORIES.includes(body.category)) patch.category = body.category
  if (body.due_date !== undefined) patch.due_date = body.due_date || null
  if (typeof body.responsible === 'string') patch.responsible = body.responsible
  if (typeof body.notes === 'string') patch.notes = body.notes
  if (STATUSES.includes(body.status)) {
    patch.status = body.status
    patch.completed_at = (body.status === 'approved' || body.status === 'waived') ? new Date().toISOString() : null
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { data, error } = await ctx.admin!.from('club_compliance_items').update(patch).eq('id', id).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name,
    action: body.status ? 'status' : 'edit',
    entity_type: 'compliance', entity_id: id, entity_label: data?.title || null,
    detail: body.status ? `→ ${body.status}` : null,
  })
  return NextResponse.json({ item: data })
}

// DELETE — ?id=
export async function DELETE(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const id = req.nextUrl.searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { data: existing } = await ctx.admin!.from('club_compliance_items').select('title').eq('id', id).single()
  const { error } = await ctx.admin!.from('club_compliance_items').delete().eq('id', id)
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'delete',
    entity_type: 'compliance', entity_id: id, entity_label: existing?.title || null,
  })
  return NextResponse.json({ ok: true })
}
