import { NextRequest, NextResponse } from 'next/server'
import {
  authDocUser, canAccessPlayer, DOC_TYPES, DocType, DOCUMENT_BUCKET,
  ALLOWED_MIME, MAX_DOC_BYTES, isMissingDocTable,
} from '@/lib/playerDocuments'

export const dynamic = 'force-dynamic'

// GET /api/player-documents?playerId=... — list a player's documents with
// short-lived signed download URLs. Defaults to the caller's own documents.
export async function GET(request: NextRequest) {
  const a = await authDocUser()
  if ('error' in a) return a.error
  const playerId = request.nextUrl.searchParams.get('playerId') || a.authUser.id
  if (!canAccessPlayer(a, playerId)) {
    return NextResponse.json({ error: 'You do not have access to these documents' }, { status: 403 })
  }
  try {
    const { data, error } = await a.admin
      .from('player_documents')
      .select('*')
      .eq('player_id', playerId)
      .order('uploaded_at', { ascending: false })
    if (error) {
      if (isMissingDocTable(error)) return NextResponse.json({ documents: [], migrationRequired: true })
      throw error
    }
    // Mint a signed URL per file (1 hour), service-role only.
    const documents = await Promise.all((data || []).map(async (d: any) => {
      let download_url: string | null = null
      try {
        const { data: u } = await a.admin.storage.from(DOCUMENT_BUCKET).createSignedUrl(d.storage_path, 3600)
        download_url = u?.signedUrl ?? null
      } catch { /* non-fatal */ }
      return { ...d, download_url }
    }))
    return NextResponse.json({ documents, canVerify: a.role === 'data_admin', role: a.role })
  } catch (e: any) {
    console.error('[player-documents GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST /api/player-documents — multipart upload { file, player_id, doc_type }.
// A player may upload only their own; data_admin + admin may upload for anyone.
export async function POST(request: NextRequest) {
  const a = await authDocUser()
  if ('error' in a) return a.error
  try {
    const form = await request.formData()
    const file = form.get('file') as File | null
    const playerId = String(form.get('player_id') || '').trim() || a.authUser.id
    const docType = String(form.get('doc_type') || '').trim() as DocType

    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    if (!DOC_TYPES.includes(docType)) return NextResponse.json({ error: 'Invalid document type' }, { status: 400 })
    if (!canAccessPlayer(a, playerId)) {
      return NextResponse.json({ error: 'You cannot upload documents for this player' }, { status: 403 })
    }
    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: 'File must be a PDF or image (JPG, PNG, WebP, HEIC)' }, { status: 400 })
    }
    if (file.size > MAX_DOC_BYTES) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }

    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${playerId}/${docType}-${Date.now()}.${ext}`
    const bytes = Buffer.from(await file.arrayBuffer())

    const { error: upErr } = await a.admin.storage
      .from(DOCUMENT_BUCKET)
      .upload(path, bytes, { upsert: false, contentType: file.type })
    if (upErr) {
      if (/bucket not found/i.test(upErr.message || '')) {
        return NextResponse.json({ error: 'Document storage is not set up yet. Run migration 072_player_documents.sql.', migrationRequired: true }, { status: 400 })
      }
      return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 })
    }

    const { data: row, error: insErr } = await a.admin
      .from('player_documents')
      .insert({
        player_id: playerId,
        doc_type: docType,
        file_name: file.name,
        storage_path: path,
        mime_type: file.type,
        file_size: file.size,
        status: 'pending',
        uploaded_by: a.authUser.id,
      })
      .select()
      .single()
    if (insErr) {
      // Roll back the uploaded object so we never orphan a file without a row.
      await a.admin.storage.from(DOCUMENT_BUCKET).remove([path]).catch(() => {})
      if (isMissingDocTable(insErr)) {
        return NextResponse.json({ error: 'Documents table is not set up yet. Run migration 072_player_documents.sql.', migrationRequired: true }, { status: 400 })
      }
      throw insErr
    }
    return NextResponse.json({ document: row }, { status: 201 })
  } catch (e: any) {
    console.error('[player-documents POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE /api/player-documents?id=... — owner (while pending) or staff.
export async function DELETE(request: NextRequest) {
  const a = await authDocUser()
  if ('error' in a) return a.error
  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  try {
    const { data: doc, error: findErr } = await a.admin
      .from('player_documents').select('*').eq('id', id).single()
    if (findErr || !doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })

    const isStaff = a.role === 'data_admin' || a.role === 'admin'
    const isOwnerPending = doc.player_id === a.authUser.id && doc.status === 'pending'
    if (!isStaff && !isOwnerPending) {
      return NextResponse.json({ error: 'You cannot delete this document' }, { status: 403 })
    }

    await a.admin.storage.from(DOCUMENT_BUCKET).remove([doc.storage_path]).catch(() => {})
    const { error: delErr } = await a.admin.from('player_documents').delete().eq('id', id)
    if (delErr) throw delErr
    return NextResponse.json({ success: true })
  } catch (e: any) {
    console.error('[player-documents DELETE]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
