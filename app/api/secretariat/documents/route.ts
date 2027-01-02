import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse, logAudit } from '@/lib/secretariat'
import { DOCUMENT_BUCKET } from '@/lib/playerDocuments'

export const dynamic = 'force-dynamic'

const CATEGORIES = ['constitution', 'registration', 'correspondence', 'competition', 'minutes', 'report', 'compliance', 'other']
const STATUSES = ['draft', 'submitted', 'approved', 'archived']
const MAX_BYTES = 15 * 1024 * 1024

// GET — club documents (newest first). Each uploaded file gets a short-lived
// signed URL. ?archived=1 includes archived docs; ?category= filters.
export async function GET(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const includeArchived = req.nextUrl.searchParams.get('archived') === '1'
  const category = req.nextUrl.searchParams.get('category') || ''

  let q = ctx.admin!.from('club_documents').select('*')
  if (!includeArchived) q = q.neq('status', 'archived')
  if (category && CATEGORIES.includes(category)) q = q.eq('category', category)
  const { data, error } = await q.order('created_at', { ascending: false })
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  const docs = await Promise.all((data || []).map(async (d: any) => {
    let url: string | null = null
    if (d.storage_path) {
      try {
        const { data: s } = await ctx.admin!.storage.from(DOCUMENT_BUCKET).createSignedUrl(d.storage_path, 3600)
        url = s?.signedUrl || null
      } catch { url = null }
    }
    return { ...d, url }
  }))
  return NextResponse.json({ documents: docs })
}

// POST — add a document. multipart (optional `file`) + title/category/notes,
// or JSON metadata-only (a reference to a document held elsewhere).
export async function POST(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const { admin } = ctx

  try {
    const contentType = req.headers.get('content-type') || ''
    let title = '', category = 'other', notes: string | null = null
    let storage_path: string | null = null, file_name: string | null = null

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      title = String(form.get('title') || '').trim()
      category = CATEGORIES.includes(String(form.get('category'))) ? String(form.get('category')) : 'other'
      notes = (form.get('notes') as string) || null
      const file = form.get('file') as File | null
      if (file) {
        if (file.size > MAX_BYTES) return NextResponse.json({ error: 'File must be under 15MB' }, { status: 400 })
        const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
        const path = `club/${category}-${Date.now()}.${ext}`
        const bytes = Buffer.from(await file.arrayBuffer())
        const { error: upErr } = await admin!.storage.from(DOCUMENT_BUCKET).upload(path, bytes, { upsert: false, contentType: file.type })
        if (upErr) {
          if (/bucket not found/i.test(upErr.message || '')) {
            return NextResponse.json({ error: 'Document storage is not set up. Run migration 072_player_documents.sql.', migrationRequired: true }, { status: 400 })
          }
          return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 })
        }
        storage_path = path
        file_name = file.name
      }
    } else {
      const body = await req.json()
      title = String(body.title || '').trim()
      category = CATEGORIES.includes(body.category) ? body.category : 'other'
      notes = body.notes || null
    }

    if (!title) return NextResponse.json({ error: 'A title is required' }, { status: 400 })

    const { data, error } = await admin!.from('club_documents').insert({
      title, category, notes, storage_path, file_name,
      status: 'submitted', uploaded_by: ctx.authUser.id,
    }).select().single()
    if (error) {
      if (storage_path) await admin!.storage.from(DOCUMENT_BUCKET).remove([storage_path]).catch(() => {})
      if (isMissingTable(error)) return migrationNeededResponse()
      throw error
    }

    await logAudit(admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'create', entity_type: 'document', entity_id: data.id, entity_label: title, detail: category })
    return NextResponse.json({ document: data }, { status: 201 })
  } catch (e: any) {
    console.error('[secretariat/documents POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// PATCH — approve / archive / edit metadata. Body: { id, status?|title?|category?|notes? }.
export async function PATCH(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const body = await req.json()
  const id = String(body.id || '')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })

  const patch: any = {}
  if (STATUSES.includes(body.status)) {
    patch.status = body.status
    patch.archived_at = body.status === 'archived' ? new Date().toISOString() : null
  }
  if (typeof body.title === 'string') patch.title = body.title.trim()
  if (CATEGORIES.includes(body.category)) patch.category = body.category
  if (typeof body.notes === 'string') patch.notes = body.notes
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

  const { data, error } = await ctx.admin!.from('club_documents').update(patch).eq('id', id).select().single()
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }

  await logAudit(ctx.admin, {
    actor_user_id: ctx.authUser.id, actor_name: ctx.name,
    action: body.status === 'approved' ? 'approve' : body.status === 'archived' ? 'archive' : 'edit',
    entity_type: 'document', entity_id: id, entity_label: data?.title || null,
    detail: body.status ? `→ ${body.status}` : null,
  })
  return NextResponse.json({ document: data })
}

// DELETE — ?id= (removes the stored file too).
export async function DELETE(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const id = req.nextUrl.searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { data: existing } = await ctx.admin!.from('club_documents').select('title, storage_path').eq('id', id).single()
  if (existing?.storage_path) await ctx.admin!.storage.from(DOCUMENT_BUCKET).remove([existing.storage_path]).catch(() => {})
  const { error } = await ctx.admin!.from('club_documents').delete().eq('id', id)
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  await logAudit(ctx.admin, { actor_user_id: ctx.authUser.id, actor_name: ctx.name, action: 'delete', entity_type: 'document', entity_id: id, entity_label: existing?.title || null })
  return NextResponse.json({ ok: true })
}
