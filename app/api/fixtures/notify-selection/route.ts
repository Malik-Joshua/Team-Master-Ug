import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email'
import { buildMatchSelectionContent } from '@/lib/matchEmail'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const SELECTOR_ROLES = ['coach', 'asst_coach', 'admin', 'data_admin']
const PLACEHOLDER_EMAIL = /@roster\.local$/i

function tournamentLabel(t?: string | null): string | null {
  if (!t) return null
  const map: Record<string, string> = { league: 'League', uganda_cup: 'Uganda Cup', sevens: 'Sevens', friendly: 'Friendly' }
  return map[t] || t
}

// POST { matchId } — email every currently selected player a "confirm your
// availability" message. Best-effort: one bad address never aborts the rest.
export async function POST(request: NextRequest) {
  try {
    const { matchId } = await request.json()
    if (!matchId) return NextResponse.json({ error: 'matchId is required' }, { status: 400 })

    const supabase = await createClient()
    const { data: { user: authUser }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
    if (!profile || !SELECTOR_ROLES.includes(profile.role)) {
      return NextResponse.json({ error: 'Only coaches, admins and data managers can notify a squad' }, { status: 403 })
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

    // Selections for this match, including the per-player confirm token.
    const { data: selections, error: selErr } = await admin
      .from('fixture_team_selections')
      .select('player_id, is_starting, is_substitute, position, jersey_number, is_captain, is_assistant_captain, confirm_token')
      .eq('match_id', matchId)
    if (selErr) {
      if (/confirm_token|column .* does not exist|availability_status/i.test(selErr.message || '')) {
        return NextResponse.json({ error: 'Run migration 071_match_availability.sql first.', migrationRequired: true }, { status: 400 })
      }
      throw selErr
    }
    if (!selections || selections.length === 0) {
      return NextResponse.json({ error: 'No squad has been selected for this fixture yet.' }, { status: 400 })
    }

    const { data: match } = await admin
      .from('matches').select('match_date, opponent, venue, tournament_type').eq('id', matchId).single()
    if (!match) return NextResponse.json({ error: 'Fixture not found' }, { status: 404 })

    const matchDateLabel = new Date(match.match_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

    const { data: club } = await admin
      .from('club_settings').select('club_name').order('updated_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()
    const clubName = (club as any)?.club_name || null

    // Player names + emails.
    const playerIds = selections.map((s: any) => s.player_id)
    const { data: profiles } = await admin
      .from('user_profiles').select('user_id, name, email').in('user_id', playerIds)
    const pMap = new Map((profiles || []).map((p: any) => [p.user_id, p]))

    let sent = 0, failed = 0, skipped = 0
    const failures: string[] = []
    for (const s of selections) {
      const p: any = pMap.get(s.player_id)
      const email = p?.email
      if (!email || PLACEHOLDER_EMAIL.test(email)) { skipped++; continue }
      const content = buildMatchSelectionContent({
        playerName: p?.name || 'Player',
        opponent: match.opponent,
        matchDateLabel,
        venue: match.venue,
        competition: tournamentLabel(match.tournament_type),
        isStarting: !!s.is_starting,
        isSubstitute: !!s.is_substitute,
        position: s.position,
        jerseyNumber: s.jersey_number,
        isCaptain: !!s.is_captain,
        isAssistantCaptain: !!s.is_assistant_captain,
        confirmToken: s.confirm_token,
        clubName,
      })
      const res = await sendEmail({ to: email, subject: content.subject, html: content.html, text: content.text })
      if (res.sent) sent++
      else { failed++; if (failures.length < 3) failures.push(`${p?.name || email}: ${res.error}`) }
    }

    return NextResponse.json({
      success: true, total: selections.length, sent, failed, skipped,
      emailConfigured: !(sent === 0 && failed > 0 && failures.every((f) => /No email provider/.test(f))),
      failures,
    })
  } catch (e: any) {
    console.error('[fixtures/notify-selection]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
