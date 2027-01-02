'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { getDashboardPathForRole } from '@/lib/roleRoutes'
import {
  LayoutDashboard,
  Users,
  BarChart3,
  DollarSign,
  Package,
  MessageSquare,
  MessagesSquare,
  FileText,
  Calendar,
  Settings,
  LogOut,
  Menu,
  X,
  User,
  Trophy,
  HeartPulse,
  UserCircle,
  Dumbbell,
  ChevronDown,
  MoreVertical,
  ShieldCheck,
  History,
  FileCheck,
  CalendarClock,
  Activity,
  ClipboardList,
  Megaphone,
  FolderArchive,
  ShieldAlert,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSidebar } from '@/contexts/SidebarContext'

interface NavItem {
  name: string
  href: string
  icon: React.ComponentType<{ className?: string }>
  roles?: string[]
  // Which sidebar group this belongs under. Declared explicitly rather than
  // inferred from array position: the list is filtered per role first, so
  // slicing the *filtered* array at a fixed index put the MAIN/CLUB boundary
  // in an arbitrary place for any role that doesn't see every item (and could
  // leave a section header rendered with nothing under it).
  section: 'main' | 'club'
}

const navigationItems: NavItem[] = [
  { section: 'main', name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { section: 'main', name: 'Players', href: '/players', icon: Users, roles: ['coach', 'asst_coach', 'sc_coach', 'data_admin', 'admin', 'secretariat'] },
  { section: 'main', name: 'Performance', href: '/performance', icon: BarChart3 },
  { section: 'main', name: 'Training', href: '/training', icon: Calendar, roles: ['player', 'coach', 'asst_coach', 'sc_coach', 'data_admin', 'admin', 'club_captain'] },
  { section: 'main', name: 'Fixtures', href: '/fixtures', icon: Trophy, roles: ['coach', 'asst_coach', 'sc_coach', 'data_admin', 'admin', 'club_captain', 'secretariat'] },
  { section: 'club', name: 'Squads', href: '/squads', icon: ShieldCheck, roles: ['admin', 'data_admin', 'coach', 'asst_coach', 'sc_coach'] },
  { section: 'club', name: 'Health & injuries', href: '/dashboard/physio', icon: HeartPulse, roles: ['physio', 'admin', 'coach', 'asst_coach', 'sc_coach', 'data_admin', 'club_captain'] },
  { section: 'club', name: 'Fitness', href: '/fitness', icon: Activity, roles: ['sc_coach', 'physio', 'admin', 'data_admin'] },
  { section: 'club', name: 'Gym & fitness', href: '/gym', icon: Dumbbell, roles: ['player', 'coach', 'asst_coach', 'sc_coach', 'data_admin', 'admin'] },
  { section: 'club', name: 'Finance', href: '/finance', icon: DollarSign, roles: ['finance_admin', 'admin'] },
  { section: 'club', name: 'Inventory', href: '/inventory', icon: Package, roles: ['data_admin', 'admin', 'physio', 'finance_admin', 'coach', 'asst_coach', 'sc_coach', 'secretariat'] },
  { section: 'club', name: 'Collaboration', href: '/collaboration', icon: MessagesSquare, roles: ['coach', 'asst_coach', 'sc_coach'] },
  { section: 'club', name: 'Messages', href: '/messages', icon: MessageSquare },
  { section: 'club', name: 'Members', href: '/secretariat/members', icon: ClipboardList, roles: ['secretariat', 'admin'] },
  { section: 'club', name: 'Communications', href: '/secretariat/communications', icon: Megaphone, roles: ['secretariat', 'admin'] },
  { section: 'club', name: 'Meetings', href: '/secretariat/meetings', icon: CalendarClock, roles: ['secretariat', 'admin'] },
  { section: 'club', name: 'Documents', href: '/secretariat/documents', icon: FolderArchive, roles: ['secretariat', 'admin'] },
  { section: 'club', name: 'Compliance', href: '/secretariat/compliance', icon: ShieldAlert, roles: ['secretariat', 'admin'] },
  { section: 'club', name: 'Reports', href: '/reports', icon: FileText, roles: ['data_admin', 'finance_admin', 'admin', 'club_captain', 'secretariat'] },
  { section: 'club', name: 'Legacy data', href: '/legacy', icon: History, roles: ['admin', 'data_admin', 'coach', 'asst_coach', 'sc_coach'] },
  { section: 'club', name: 'Document review', href: '/document-review', icon: FileCheck, roles: ['admin', 'data_admin'] },
  { section: 'club', name: 'Season', href: '/season', icon: CalendarClock, roles: ['admin'] },
  { section: 'club', name: 'Staff', href: '/staff', icon: UserCircle, roles: ['admin'] },
  { section: 'club', name: 'Settings', href: '/settings', icon: Settings },
]

interface ClubSettings {
  primary_color?: string
  secondary_color?: string
  club_nickname?: string
  badge_url?: string
  league?: string
}

interface SidebarProps {
  userRole: string
  onLogout: () => void
  clubSettings?: ClubSettings | null
  userName?: string
  userAvatar?: string | null
}

export default function Sidebar({ userRole, onLogout, clubSettings, userName, userAvatar }: SidebarProps) {
  const clubName = clubSettings?.club_nickname || 'Team Master'
  const clubLeague = clubSettings?.league || 'Rugby · Premiership'
  const badgeUrl = clubSettings?.badge_url || null
  const { collapsed, setCollapsed } = useSidebar()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [pendingDocs, setPendingDocs] = useState(0)
  const pathname = usePathname()

  // Pending document-review count for the nav badge (staff who can verify).
  useEffect(() => {
    if (userRole !== 'admin' && userRole !== 'data_admin') return
    let cancelled = false
    const fetchCount = async () => {
      try {
        const res = await fetch('/api/player-documents/pending?countOnly=1')
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled) setPendingDocs(data.count || 0)
      } catch { /* non-fatal */ }
    }
    fetchCount()
    // Refresh when returning to the tab / after reviewing on the page.
    const onFocus = () => fetchCount()
    window.addEventListener('focus', onFocus)
    return () => { cancelled = true; window.removeEventListener('focus', onFocus) }
  }, [userRole, pathname])

  // The generic "/dashboard" needs an exact match rather than prefix
  // matching: every role-specific dashboard lives one level under it at
  // /dashboard/<role>, so a startsWith('/dashboard/') check would light up
  // "Dashboard" AND that role's own item simultaneously — the "two cells
  // illuminated at once" bug. Role-specific hrefs (including the resolved
  // dashboardHref below) match exactly here anyway. Every other nav item
  // keeps prefix matching so their own sub-pages still highlight them.
  const isNavItemActive = (href: string) =>
    href === '/dashboard' ? pathname === '/dashboard' : pathname === href || pathname?.startsWith(href + '/')

  // Where this role's dashboard actually lives. Most roles don't render the
  // generic /dashboard page at all — it mounts, sees the role, and pushes
  // them to /dashboard/<role>. Linking "Dashboard" straight at the real
  // destination skips that redirect bounce (an extra mount + data fetch) and,
  // more importantly, makes the active highlight land on the right item.
  const dashboardHref = getDashboardPathForRole(userRole)

  const filteredNavItems = navigationItems
    .map((item) => (item.href === '/dashboard' ? { ...item, href: dashboardHref } : item))
    // Drop any item that now duplicates the dashboard link. This is the
    // physio case: their dashboard IS /dashboard/physio, which also appears
    // as the "Health & injuries" entry — so the sidebar showed two rows
    // pointing at the same page, and clicking "Dashboard" looked broken
    // because it just re-rendered the screen they were already on with the
    // OTHER row highlighted. Other roles keep "Health & injuries" as a
    // genuine, separate read-only view.
    .filter((item, i, arr) => item.href !== dashboardHref || arr.findIndex((x) => x.href === dashboardHref) === i)
    .filter((item) => !item.roles || item.roles.includes(userRole))

  // Get initials for avatar
  const getInitials = (name: string) => name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
  const clubInitials = getInitials(clubName)

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
    <>
      {/* Logo */}
      <div className="flex items-center gap-2.5 p-4 border-b" style={{ borderColor: 'var(--tm-sidebar-border)' }}>
        <div className="w-[34px] h-[34px] flex-shrink-0 rounded-lg flex items-center justify-center font-serif text-sm font-medium" style={{ background: 'var(--tm-secondary)', color: 'var(--tm-text-on-secondary)' }}>
          TM
        </div>
        {(!collapsed || isMobile) && (
          <span className="text-sm font-medium" style={{ color: 'var(--tm-sidebar-text)' }}>Team Master</span>
        )}
      </div>

      {/* Club pill */}
      <Link href="/profile" className="block mx-3 mt-3 p-2 rounded-md border flex items-center gap-2 cursor-pointer hover:opacity-90 transition-opacity" style={{ background: 'var(--tm-sidebar-logo-bg)', borderColor: 'var(--tm-sidebar-border)' }}>
        {badgeUrl ? (
          <img src={badgeUrl} alt="Club badge" className="w-[30px] h-[30px] flex-shrink-0 rounded-full object-cover bg-white" />
        ) : (
          <div className="w-[30px] h-[30px] flex-shrink-0 rounded-full flex items-center justify-center text-xs font-medium" style={{ background: 'var(--tm-secondary)', color: 'var(--tm-text-on-secondary)' }}>
            {clubInitials}
          </div>
        )}
        {(!collapsed || isMobile) && (
          <div className="flex-1 min-w-0">
            <div className="text-xs font-medium truncate" style={{ color: 'var(--tm-sidebar-text)' }}>{clubName}</div>
            <div className="text-[10px] truncate" style={{ color: 'var(--tm-sidebar-text-muted)' }}>{clubLeague}</div>
          </div>
        )}
        {(!collapsed || isMobile) && (
          <ChevronDown className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--tm-sidebar-text-muted)' }} />
        )}
      </Link>

      {/* Navigation — grouped by each item's declared `section`. A heading is
          only rendered when that section actually has items for this role, so
          a role that sees nothing in a group (e.g. the physio, whose only
          former "Club" entry was the Health & injuries link that IS their
          dashboard) never gets a stranded heading with nothing under it. */}
      <nav className="flex-1 py-2.5 overflow-y-auto">
        {([
          { key: 'main', label: 'Main' },
          { key: 'club', label: 'Club' },
        ] as const).map(({ key, label }) => {
          const items = filteredNavItems.filter((item) => item.section === key)
          if (items.length === 0) return null
          return (
            <div key={key}>
              <div className="px-4 pt-3 pb-1 text-[10px] font-medium tracking-wider uppercase" style={{ color: 'var(--tm-sidebar-text-muted)' }}>{label}</div>
              {items.map((item) => {
                const Icon = item.icon
                const isActive = isNavItemActive(item.href)
                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    onClick={() => isMobile && setMobileOpen(false)}
                    className={cn(
                      // `group` + `relative` drive the per-cell hover motion below.
                      'group relative flex items-center gap-2.5 px-3 py-2 mx-1 my-0.5 rounded-md text-xs transition-colors duration-200',
                      isActive
                        ? 'font-medium'
                        // Hover highlight uses the club's primary colour (its
                        // translucent glow token), matching the active state.
                        : 'hover:text-white/90 hover:bg-[var(--tm-sidebar-active-bg)]'
                    )}
                    title={collapsed && !isMobile ? item.name : undefined}
                    style={isActive ? { background: 'var(--tm-sidebar-active-bg)', color: 'var(--tm-sidebar-active-text)' } : { color: 'var(--tm-sidebar-text-muted)' }}
                  >
                    {/* Club-primary accent bar: grows in while interacting,
                        stays put for the active cell (see inspiration). */}
                    <span
                      aria-hidden
                      className={cn(
                        'absolute left-0 top-1/2 -translate-y-1/2 w-[3px] rounded-r-full transition-all duration-200 ease-out motion-reduce:transition-none',
                        isActive ? 'h-5' : 'h-0 group-hover:h-5'
                      )}
                      style={{ background: 'var(--tm-primary)' }}
                    />
                    {/* Cell contents glide right while the user interacts, then
                        settle back to their original position on leave. */}
                    <span className="flex items-center gap-2.5 transition-transform duration-200 ease-out group-hover:translate-x-1 motion-reduce:transform-none motion-reduce:transition-none">
                      <Icon className="w-[17px] h-[17px] flex-shrink-0" />
                      {(!collapsed || isMobile) && (
                        <span>{item.name}</span>
                      )}
                      {item.href === '/document-review' && pendingDocs > 0 && (
                        <span
                          className={cn(
                            'inline-flex items-center justify-center rounded-full bg-warning text-[10px] font-bold text-black min-w-[16px] h-4 px-1',
                            (!collapsed || isMobile) ? 'ml-auto' : 'absolute top-1 right-1'
                          )}
                          title={`${pendingDocs} document${pendingDocs === 1 ? '' : 's'} awaiting review`}
                        >
                          {pendingDocs > 9 ? '9+' : pendingDocs}
                        </span>
                      )}
                    </span>
                  </Link>
                )
              })}
            </div>
          )
        })}
      </nav>

      {/* User footer — profile link + separate sign-out */}
      <div className="border-t p-3" style={{ borderColor: 'var(--tm-sidebar-border)' }}>
        <div className="flex items-center gap-1">
          <Link
            href="/profile"
            onClick={() => isMobile && setMobileOpen(false)}
            className="flex items-center gap-2 p-2 rounded-md transition-colors flex-1 min-w-0"
            style={{ color: 'var(--tm-sidebar-text)' }}
            title="View your profile"
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--tm-sidebar-hover-bg)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            {userAvatar ? (
              <img src={userAvatar} alt={userName || 'Profile'} className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
            ) : (
              <div className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium flex-shrink-0" style={{ background: 'var(--tm-secondary)', color: 'var(--tm-text-on-secondary)' }}>
                {getInitials(userName || userRole)}
              </div>
            )}
            {(!collapsed || isMobile) && (
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium truncate" style={{ color: 'var(--tm-sidebar-text)' }}>{userName || 'My profile'}</div>
                <div className="text-[11px] capitalize truncate" style={{ color: 'var(--tm-sidebar-text-muted)' }}>{userRole.replace('_', ' ')}</div>
              </div>
            )}
          </Link>
          {(!collapsed || isMobile) && (
            <button
              onClick={() => {
                onLogout()
                if (isMobile) setMobileOpen(false)
              }}
              title="Sign out"
              aria-label="Sign out"
              className="p-2 rounded-md transition-colors flex-shrink-0"
              style={{ color: 'var(--tm-sidebar-text-muted)' }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--tm-sidebar-hover-bg)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </>
  )

  return (
    <>
      <button
        onClick={() => setMobileOpen(true)}
        className="lg:hidden fixed top-3 left-3 z-50 p-2 bg-tm-surface text-tm-text-1 rounded-lg shadow-md border border-tm-border"
        aria-label="Open menu"
      >
        <Menu className="w-6 h-6" />
      </button>

      {mobileOpen && (
        <>
          <div
            className="lg:hidden fixed inset-0 bg-black/50 z-40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="lg:hidden fixed left-0 top-0 h-full w-64 sm:w-72 md:w-80 shadow-xl z-50 flex flex-col" style={{ background: 'var(--tm-sidebar-bg)' }}>
            <SidebarContent isMobile />
          </aside>
        </>
      )}

      <aside
        className={cn(
          'hidden lg:flex lg:flex-col fixed left-0 top-0 h-full shadow-md transition-all duration-300 z-30',
          collapsed ? 'w-16' : 'w-56'
        )}
        style={{ background: 'var(--tm-sidebar-bg)' }}
      >
        <SidebarContent />
      </aside>
      
      <div className="lg:hidden w-0" />
    </>
  )
}
