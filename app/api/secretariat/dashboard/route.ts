import { NextResponse } from 'next/server'
import { requireSecretariat, isMissingTable } from '@/lib/secretariat'

export const dynamic = 'force-dynamic'

// Aggregated counts + recents for the Secretariat dashboard. Secretariat tables
// (082) degrade gracefully: if they're missing, their counts come back 0 and a
// migrationRequired flag is set, rather than failing the whole dashboard.
export async function GET() {
  const ctx = await requireSecretariat()
  if (ctx instanceof NextResponse) return ctx
  const { admin } = ctx

  const today = new Date().toISOString().slice(0, 10)
  let migrationRequired = false

  const count = async (table: string, build: (q: any) => any = (q) => q): Promise<number> => {
    try {
      const { count, error } = await build(admin!.from(table).select('*', { count: 'exact', head: true }))
      if (error) { if (isMissingTable(error)) migrationRequired = true; return 0 }
      return count || 0
    } catch { return 0 }
  }

  // Membership
  const totalMembers = await count('user_profiles')
  const totalPlayers = await count('user_profiles', (q) => q.eq('role', 'player'))
  const totalStaff = Math.max(0, totalMembers - totalPlayers)

  // Pending player registrations → players with a document still awaiting review.
  const pendingDocs = await count('player_documents', (q) => q.eq('status', 'pending'))

  // Upcoming fixtures
  const upcomingFixtures = await count('matches', (q) => q.gte('match_date', today))

  // Governance / admin tasks
  const upcomingMeetings = await count('club_meetings', (q) => q.eq('status', 'scheduled').gte('scheduled_at', new Date().toISOString()))
  const openActions = await count('club_action_items', (q) => q.in('status', ['open', 'in_progress']))
  const docsAwaiting = await count('club_documents', (q) => q.eq('status', 'submitted'))
  const compliancePending = await count('club_compliance_items', (q) => q.in('status', ['pending', 'submitted']))
  const complianceOverdue = await count('club_compliance_items', (q) => q.eq('status', 'pending').lt('due_date', today))

  // Upcoming fixtures list (small)
  let fixtures: any[] = []
  try {
    const { data } = await admin!.from('matches')
      .select('id, match_date, opponent, venue, status')
      .gte('match_date', today).order('match_date', { ascending: true }).limit(5)
    fixtures = data || []
  } catch { fixtures = [] }

  // Upcoming meetings list
  let meetings: any[] = []
  try {
    const { data, error } = await admin!.from('club_meetings')
      .select('id, title, meeting_type, scheduled_at, status')
      .eq('status', 'scheduled').order('scheduled_at', { ascending: true }).limit(5)
    if (error && isMissingTable(error)) migrationRequired = true
    meetings = data || []
  } catch { meetings = [] }

  // Recent administrative activity (audit)
  let activity: any[] = []
  try {
    const { data, error } = await admin!.from('club_audit_log')
      .select('id, actor_name, action, entity_type, entity_label, created_at')
      .order('created_at', { ascending: false }).limit(8)
    if (error && isMissingTable(error)) migrationRequired = true
    activity = data || []
  } catch { activity = [] }

  return NextResponse.json({
    stats: {
      totalMembers, totalPlayers, totalStaff,
      pendingRegistrations: pendingDocs,
      upcomingFixtures,
      pendingTasks: openActions + compliancePending,
      upcomingMeetings,
      docsAwaiting,
      complianceOverdue,
    },
    fixtures, meetings, activity,
    migrationRequired,
  })
}
