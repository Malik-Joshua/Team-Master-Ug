import { NextRequest, NextResponse } from 'next/server'
import { authDocUser, canVerify, isMissingDocTable } from '@/lib/playerDocuments'

export const dynamic = 'force-dynamic'

// PATCH /api/player-documents/[id] — verify or reject a document.
// Data Admin + Admin. Body: { status: 'verified' | 'rejected', note?: string }.
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const a = await authDocUser()
  if ('error' in a) return a.error
  if (!canVerify(a)) {
    return NextResponse.json({ error: 'Only the Data Admin or Admin can verify documents' }, { status: 403 })
  }
  try {
    const body = await request.json()
    const status = body.status === 'verified' ? 'verified' : body.status === 'rejected' ? 'rejected' : null
    if (!status) return NextResponse.json({ error: 'status must be verified or rejected' }, { status: 400 })
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null
    if (status === 'rejected' && !note) {
      return NextResponse.json({ error: 'A reason is required when rejecting' }, { status: 400 })
    }

    const { data: row, error } = await a.admin
      .from('player_documents')
      .update({
        status,
        review_note: note,
        verified_by: a.authUser.id,
        verified_at: new Date().toISOString(),
      })
      .eq('id', params.id)
      .select()
      .single()
    if (error) {
      if (isMissingDocTable(error)) return NextResponse.json({ error: 'Documents table is not set up yet. Run migration 072.', migrationRequired: true }, { status: 400 })
      throw error
    }
    if (!row) return NextResponse.json({ error: 'Document not found' }, { status: 404 })

    // Let the player know the outcome (best-effort, non-fatal). The
    // notifications.type column is constrained to info/success/warning/error.
    try {
      await a.admin.from('notifications').insert({
        user_id: row.player_id,
        type: status === 'verified' ? 'success' : 'warning',
        title: status === 'verified' ? 'Document verified' : 'Document needs attention',
        message: status === 'verified'
          ? `Your ${row.doc_type.replace(/_/g, ' ')} has been verified.`
          : `Your ${row.doc_type.replace(/_/g, ' ')} was rejected: ${note}`,
        reference_type: 'player_document',
        reference_id: row.id,
      })
    } catch { /* non-fatal */ }

    return NextResponse.json({ document: row })
  } catch (e: any) {
    console.error('[player-documents PATCH]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
