import { NextRequest, NextResponse } from 'next/server'
import { authSeasonAdmin, isAuthErr, isMissingSeasonTables } from '@/lib/seasonRollover'

export const dynamic = 'force-dynamic'

// GET — list snapshotted seasons (club records), or ?season=YYYY for that
// season's per-player snapshots too. Admin only.
export async function GET(request: NextRequest) {
  const auth = await authSeasonAdmin()
  if (isAuthErr(auth)) return auth.error
  const { admin } = auth
  try {
    const season = request.nextUrl.searchParams.get('season')

    const { data: clubSnaps, error: cErr } = await admin
      .from('season_club_snapshots').select('*').order('season_year', { ascending: false })
    if (cErr) {
      if (isMissingSeasonTables(cErr)) return NextResponse.json({ migrationNeeded: true, seasons: [], players: [] })
      throw cErr
    }

    let players: any[] = []
    if (season) {
      const { data } = await admin
        .from('season_player_snapshots').select('*')
        .eq('season_year', parseInt(season, 10))
        .order('games', { ascending: false })
      players = data || []
    }

    return NextResponse.json({ seasons: clubSnaps || [], players })
  } catch (e: any) {
    console.error('[season/snapshots GET]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
