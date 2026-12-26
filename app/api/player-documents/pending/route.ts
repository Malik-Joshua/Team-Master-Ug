import { NextRequest, NextResponse } from 'next/server'
import { authDocUser, canVerify, DOCUMENT_BUCKET, isMissingDocTable } from '@/lib/playerDocuments'

export const dynamic = 'force-dynamic'

// GET /api/player-documents/pending — central review queue for staff who can
// verify (data_admin + admin). Returns documents awaiting review across all
// players, newest first, each with the player's name and a signed download URL,
// plus a count for the nav badge. Pass ?countOnly=1 for just the count.
export async function GET(request: NextRequest) {
  const a = await authDocUser()
  if ('error' in a) return a.error
  if (!canVerify(a)) {
    return NextResponse.json({ error: 'You do not have access to the review queue' }, { status: 403 })
  }
  const countOnly = request.nextUrl.searchParams.get('countOnly') === '1'
  try {
    const { data, error } = await a.admin
      .from('player_documents')
      .select('*')
      .eq('status', 'pending')
      .order('uploaded_at', { ascending: false })
    if (error) {
      if (isMissingDocTable(error)) return NextResponse.json({ documents: [], count: 0, migrationRequired: true })
      throw error
    }

    const rows: any[] = data || []
    if (countOnly) return NextResponse.json({ count: rows.length })

    // Resolve player names in one query.
    const playerIds = Array.from(new Set(rows.map((r) => r.player_id).filter(Boolean)))
    const nameById: Record<string, string> = {}
    if (playerIds.length > 0) {
      const { data: profiles } = await a.admin
        .from('user_profiles')
        .select('user_id, name')
        .in('user_id', playerIds)
      ;(profiles || []).forEach((p: any) => { nameById[p.user_id] = p.name })
    }

    const documents = await Promise.all(rows.map(async (d) => {
      let download_url: string | null = null
      try {
        const { data: u } = await a.admin.storage.from(DOCUMENT_BUCKET).createSignedUrl(d.storage_path, 3600)
        download_url = u?.signedUrl ?? null
      } catch { /* non-fatal */ }
      return { ...d, player_name: nameById[d.player_id] || 'Unknown player', download_url }
    }))

    return NextResponse.json({ documents, count: documents.length, role: a.role })
  } catch (e: any) {
    console.error('[player-documents pending GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
