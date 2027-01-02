'use client'

import { useEffect, useState, useCallback } from 'react'
import Layout from '@/components/Layout'
import StatCard from '@/components/StatCard'
import Link from 'next/link'
import {
  Users, ClipboardList, Trophy, CheckSquare, CalendarClock, FolderArchive,
  ShieldAlert, Megaphone, Activity, AlertTriangle, ArrowRight,
} from 'lucide-react'

interface Stats {
  totalMembers: number; totalPlayers: number; totalStaff: number
  pendingRegistrations: number; upcomingFixtures: number; pendingTasks: number
  upcomingMeetings: number; docsAwaiting: number; complianceOverdue: number
}

const ACTION_LABELS: Record<string, string> = {
  create: 'created', edit: 'edited', approve: 'approved', reject: 'rejected',
  archive: 'archived', delete: 'deleted', status: 'updated',
}

function timeAgo(iso: string): string {
  const d = new Date(iso).getTime()
  const mins = Math.round((Date.now() - d) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.round(hrs / 24)}d ago`
}

export default function SecretariatDashboard() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [migrationRequired, setMigrationRequired] = useState(false)
  const [stats, setStats] = useState<Stats | null>(null)
  const [fixtures, setFixtures] = useState<any[]>([])
  const [meetings, setMeetings] = useState<any[]>([])
  const [activity, setActivity] = useState<any[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/secretariat/dashboard', { cache: 'no-store' })
      if (res.status === 403) { setDenied(true); return }
      const data = await res.json()
      setStats(data.stats || null)
      setFixtures(data.fixtures || [])
      setMeetings(data.meetings || [])
      setActivity(data.activity || [])
      setMigrationRequired(!!data.migrationRequired)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (denied) {
    return (
      <Layout pageTitle="Secretariat">
        <div className="rounded-xl border border-tm-border bg-tm-surface p-8 text-center">
          <ClipboardList className="mx-auto mb-3 h-8 w-8 text-tm-text-3" />
          <p className="font-semibold text-tm-text-1">No access</p>
          <p className="mt-1 text-sm text-tm-text-3">This dashboard is for the Secretariat and admins.</p>
        </div>
      </Layout>
    )
  }

  return (
    <Layout pageTitle="Secretariat">
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-tm-text-1">Secretariat</h1>
          <p className="text-sm text-tm-text-3">The club&apos;s administrative coordination centre — membership, governance, compliance and official communications.</p>
        </div>

        {migrationRequired && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-tm-text-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-warning" />
            <span>Some Secretariat features need migration <code>082_secretariat.sql</code>. Counts for those show 0 until it&apos;s run.</span>
          </div>
        )}

        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard title="Registered members" value={stats?.totalMembers ?? '—'} icon={Users} href="/secretariat/members"
            description={stats ? `${stats.totalPlayers} players · ${stats.totalStaff} staff` : undefined} />
          <StatCard title="Pending registrations" value={stats?.pendingRegistrations ?? '—'} icon={ClipboardList} href="/secretariat/members"
            valueColor={stats && stats.pendingRegistrations > 0 ? 'text-warning' : undefined} />
          <StatCard title="Upcoming fixtures" value={stats?.upcomingFixtures ?? '—'} icon={Trophy} href="/fixtures" />
          <StatCard title="Pending admin tasks" value={stats?.pendingTasks ?? '—'} icon={CheckSquare} href="/secretariat/compliance"
            valueColor={stats && stats.pendingTasks > 0 ? 'text-warning' : undefined} />
          <StatCard title="Upcoming meetings" value={stats?.upcomingMeetings ?? '—'} icon={CalendarClock} href="/secretariat/meetings" />
          <StatCard title="Docs awaiting approval" value={stats?.docsAwaiting ?? '—'} icon={FolderArchive} href="/secretariat/documents"
            valueColor={stats && stats.docsAwaiting > 0 ? 'text-warning' : undefined} />
          <StatCard title="Compliance overdue" value={stats?.complianceOverdue ?? '—'} icon={ShieldAlert} href="/secretariat/compliance"
            valueColor={stats && stats.complianceOverdue > 0 ? 'text-[#E05757]' : undefined} />
          <StatCard title="Communications" value="Open" icon={Megaphone} href="/secretariat/communications" />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Upcoming meetings */}
          <div className="rounded-xl border border-tm-border bg-tm-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold text-tm-text-1"><CalendarClock className="h-4 w-4 text-tm-secondary" /> Upcoming meetings</h2>
              <Link href="/secretariat/meetings" className="text-xs font-semibold text-tm-primary hover:underline">Manage</Link>
            </div>
            {meetings.length === 0 ? (
              <p className="py-4 text-center text-sm text-tm-text-3">No meetings scheduled.</p>
            ) : (
              <ul className="space-y-2">
                {meetings.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 rounded-lg border border-tm-border bg-tm-bg p-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-tm-text-1">{m.title}</p>
                      <p className="text-xs text-tm-text-3">{m.scheduled_at ? new Date(m.scheduled_at).toLocaleString() : 'Unscheduled'} · {m.meeting_type}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Upcoming fixtures */}
          <div className="rounded-xl border border-tm-border bg-tm-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold text-tm-text-1"><Trophy className="h-4 w-4 text-tm-secondary" /> Upcoming fixtures</h2>
              <Link href="/fixtures" className="text-xs font-semibold text-tm-primary hover:underline">View</Link>
            </div>
            {fixtures.length === 0 ? (
              <p className="py-4 text-center text-sm text-tm-text-3">No upcoming fixtures.</p>
            ) : (
              <ul className="space-y-2">
                {fixtures.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2 rounded-lg border border-tm-border bg-tm-bg p-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-tm-text-1">vs {f.opponent}</p>
                      <p className="text-xs text-tm-text-3">{new Date(f.match_date).toLocaleDateString()}{f.venue ? ` · ${f.venue}` : ''}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Recent administrative activity (audit) */}
        <div className="rounded-xl border border-tm-border bg-tm-surface p-4">
          <h2 className="mb-3 flex items-center gap-2 font-semibold text-tm-text-1"><Activity className="h-4 w-4 text-tm-secondary" /> Recent administrative activity</h2>
          {loading ? (
            <p className="py-4 text-center text-sm text-tm-text-3">Loading…</p>
          ) : activity.length === 0 ? (
            <p className="py-4 text-center text-sm text-tm-text-3">No recorded activity yet.</p>
          ) : (
            <ul className="divide-y divide-tm-border">
              {activity.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 truncate text-tm-text-1">
                    <b>{a.actor_name}</b> {ACTION_LABELS[a.action] || a.action} {a.entity_type.replace(/_/g, ' ')}
                    {a.entity_label ? <span className="text-tm-text-3"> · {a.entity_label}</span> : null}
                  </span>
                  <span className="flex-shrink-0 text-xs text-tm-text-3">{timeAgo(a.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Layout>
  )
}
