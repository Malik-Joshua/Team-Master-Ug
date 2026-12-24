import { NextRequest, NextResponse } from 'next/server'
import { isMissingLegacyTables } from '@/lib/legacyStats'
import { getLiveSeasonYear, seasonBoundaryError } from '@/lib/legacyGuards'
import { authLegacyRead, authLegacyWrite } from '@/lib/legacyAuth'

export const dynamic = 'force-dynamic'

const NUMERIC_FIELDS = ['played', 'won', 'drawn', 'lost', 'points_for', 'points_against', 'tries_for', 'tries_against'] as const

// GET — all legacy club season records (newest season first). Club-wide, so
// every viewer role (admin / data_admin / coaches) sees the same records.
export async function GET() {
  const a = await authLegacyRead()
  if ('error' in a) return a.error
  try {
    const { data, error } = await a.admin.from('legacy_club_season_stats').select('*').order('season_year', { ascending: false })
    if (error) {
      if (isMissingLegacyTables(error)) return NextResponse.json({ rows: [], migrationRequired: true })
      throw error
    }
    return NextResponse.json({ rows: data || [] })
  } catch (e: any) {
    console.error('[legacy/club-stats GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// POST — create/update the club record for a season (one row per season_year).
export async function POST(request: NextRequest) {
  const a = await authLegacyWrite()
  if ('error' in a) return a.error
  try {
    const body = await request.json()
    const season_year = parseInt(body.season_year, 10)
    if (!Number.isFinite(season_year)) return NextResponse.json({ error: 'A valid season is required' }, { status: 400 })

    // Boundary: legacy only for past seasons.
    const liveSeason = await getLiveSeasonYear(a.admin)
    const boundaryErr = seasonBoundaryError(season_year, liveSeason)
    if (boundaryErr) return NextResponse.json({ error: boundaryErr }, { status: 400 })

    // One-method-per-season: a season carried as detailed past fixtures must not
    // ALSO get a summary baseline, or its W/L/D would be counted twice.
    try {
      const { count } = await a.admin
        .from('matches').select('id', { count: 'exact', head: true })
        .eq('source', 'legacy').eq('season_year', season_year)
      if ((count || 0) > 0) {
        return NextResponse.json({
          error: `This season already has ${count} past fixture${count === 1 ? '' : 's'} entered. Use the Past fixtures tab for it, or delete those fixtures first — don't enter both, or the record would be double-counted.`,
          code: 'method_conflict',
        }, { status: 409 })
      }
    } catch { /* matches.source/season_year may not exist pre-070; skip the check */ }

    const row: any = {
      season_year,
      honours: body.honours ? String(body.honours).trim() : null,
      notes: body.notes ? String(body.notes) : null,
      updated_at: new Date().toISOString(),
    }
    for (const f of NUMERIC_FIELDS) row[f] = Math.max(0, Math.floor(Number(body[f]) || 0))
    if (row.won + row.drawn + row.lost > row.played) {
      row.played = row.won + row.drawn + row.lost // keep played consistent
    }

    const { data: found } = await a.admin.from('legacy_club_season_stats').select('id').eq('season_year', season_year).maybeSingle()
    if (found?.id) {
      const { data, error } = await a.admin.from('legacy_club_season_stats').update(row).eq('id', found.id).select().single()
      if (error) throw error
      return NextResponse.json({ row: data })
    }
    row.created_by = a.authUser.id
    const { data, error } = await a.admin.from('legacy_club_season_stats').insert(row).select().single()
    if (error) {
      if (isMissingLegacyTables(error)) return NextResponse.json({ error: 'Run migration 070_legacy_data.sql first.' }, { status: 400 })
      throw error
    }
    return NextResponse.json({ row: data }, { status: 201 })
  } catch (e: any) {
    console.error('[legacy/club-stats POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}

// DELETE — remove a season's club record (?id=...).
export async function DELETE(request: NextRequest) {
  const a = await authLegacyWrite()
  if ('error' in a) return a.error
  const id = request.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { error } = await a.admin.from('legacy_club_season_stats').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
