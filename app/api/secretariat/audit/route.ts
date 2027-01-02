import { NextRequest, NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable, migrationNeededResponse } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

// GET — the administrative audit trail, newest first. ?limit= (default 100),
// ?entity= to filter by entity_type.
export async function GET(req: NextRequest) {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const limit = Math.min(500, Math.max(1, Number(req.nextUrl.searchParams.get('limit') || 100)))
  const entity = req.nextUrl.searchParams.get('entity') || ''

  let q = ctx.admin!.from('club_audit_log').select('*').order('created_at', { ascending: false }).limit(limit)
  if (entity) q = q.eq('entity_type', entity)
  const { data, error } = await q
  if (error) { if (isMissingTable(error)) return migrationNeededResponse(); throw error }
  return NextResponse.json({ entries: data || [] })
}
