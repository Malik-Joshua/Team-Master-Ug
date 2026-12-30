'use client'

import { useEffect, useState, useCallback } from 'react'
import { toast } from '@/lib/toast'
import { SQUAD_DEFS } from '@/lib/squads'
import Layout from '@/components/Layout'
import ConceptStatCard from '@/components/ConceptStatCard'
import { PageHeader, Button, Card, StatGrid } from '@/components/ui'
import { Users, Search, Filter, UserPlus, Eye, Edit, AlertCircle, CheckCircle, X, Save, Dumbbell, Award, RefreshCw, Upload, FileText, HeartPulse, FileSignature } from 'lucide-react'
import PlayerDocuments from '@/components/PlayerDocuments'
import PlayerMedical from '@/components/PlayerMedical'
import PlayerConsents from '@/components/PlayerConsents'
import { createClient } from '@/lib/supabase/client'
import PlayerCard from '@/components/PlayerCard'
import ImportPlayersModal from '@/components/ImportPlayersModal'

const PLAYER_ROSTER_ROLES = ['admin', 'data_admin', 'coach', 'asst_coach'] as const

interface Player {
  id: string
  user_id?: string
  name: string
  position?: string
  status: string
  email: string
  phone?: string
  profile_picture_url?: string | null
  jersey_number?: number | string | null
  player_number_display?: string | null
  age_group?: string | null
  gender?: 'male' | 'female' | null
  squad?: string | null
  squad_age_group?: string | null
  squad_gender?: string | null
  games_played?: number
  tries?: number
  tackles?: number
  sessions_attended?: number
  sessions_total?: number
}

// Training attendance as "sessions attended / sessions recorded", with the
// attendance rate alongside. Shared by the desktop table, the mobile card
// list, and the player detail modal so all three stay in sync.
function formatPlayerPosition(position?: string) {
  return position ? position.replace(/_/g, ' ') : 'Position not set'
}

function AttendanceStat({ player }: { player: Player }) {
  const total = player.sessions_total || 0
  const attended = player.sessions_attended || 0
  if (total === 0) {
    return <span className="text-tm-text-3">No data</span>
  }
  const rate = Math.round((attended / total) * 100)
  return (
    <span>
      <span className="font-semibold text-tm-text-1">{attended}/{total}</span>
      <span className="ml-1 text-xs text-tm-text-3">({rate}%)</span>
    </span>
  )
}

export default function PlayersPage() {
  const [user, setUser] = useState<any>(null)
  const [players, setPlayers] = useState<Player[]>([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [filterStatus, setFilterStatus] = useState<string>('all')
  const [squadFilter, setSquadFilter] = useState<string>('all')
  const [showAddModal, setShowAddModal] = useState(false)
  // Roster-only (login-less) toggle for the Add form — makes email optional.
  const [addRosterOnly, setAddRosterOnly] = useState(false)
  // Edit-only fields (migration 076): dual registration, bio-band note, roster-only.
  const [editSecondary, setEditSecondary] = useState('')
  const [editBioNote, setEditBioNote] = useState('')
  const [editRosterOnly, setEditRosterOnly] = useState(false)
  const [showImportModal, setShowImportModal] = useState(false)
  const [showEditModal, setShowEditModal] = useState(false)
  const [showViewModal, setShowViewModal] = useState(false)
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null)
  const [saving, setSaving] = useState(false)
  const [playerForm, setPlayerForm] = useState({
    name: '',
    email: '',
    phone: '',
    position: '',
    category: 'forwards' as 'forwards' | 'backs',
    gender: '' as '' | 'male' | 'female',
    jersey_number: '',
    date_of_birth: '',
    height_cm: '',
    weight_kg: '',
    status: 'active',
    id_number: '',
    guardian_name: '',
    guardian_relationship: '',
    guardian_phone: '',
    guardian_email: '',
    benchPressPB: '',
    squatPB: '',
    deadliftPB: '',
    pullUpPB: '',
  })
  const [showGymMetricsModal, setShowGymMetricsModal] = useState(false)
  const [selectedPlayerForGym, setSelectedPlayerForGym] = useState<Player | null>(null)
  const [gymMetricsForm, setGymMetricsForm] = useState({
    benchPressPB: '',
    squatPB: '',
    deadliftPB: '',
    pullUpPB: '',
  })
  const [savingGymMetrics, setSavingGymMetrics] = useState(false)
  const [clubCaptainStatus, setClubCaptainStatus] = useState<Record<string, boolean>>({})
  const [togglingClubCaptain, setTogglingClubCaptain] = useState<string | null>(null)
  // Suspend / fire / reinstate a player — admin lifecycle controls mirroring
  // the Staff screen.
  const [confirmAction, setConfirmAction] = useState<{ player: Player; action: 'suspend' | 'fire' | 'reinstate' } | null>(null)
  const [processingAction, setProcessingAction] = useState(false)

  const renderLifecycleButtons = (player: Player) => {
    const status = player.status
    const fired = status === 'fired'
    const suspended = status === 'suspended' || status === 'inactive'
    return (
      <>
        {!fired && !suspended && (
          <>
            <button onClick={() => setConfirmAction({ player, action: 'suspend' })} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-warning/15 text-warning hover:bg-warning/25 transition-colors" title="Suspend player">Suspend</button>
            <button onClick={() => setConfirmAction({ player, action: 'fire' })} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-secondary/15 text-secondary hover:bg-secondary/25 transition-colors" title="Fire player">Fire</button>
          </>
        )}
        {suspended && (
          <>
            <button onClick={() => setConfirmAction({ player, action: 'reinstate' })} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-success/15 text-success hover:bg-success/25 transition-colors" title="Reinstate player">Reinstate</button>
            <button onClick={() => setConfirmAction({ player, action: 'fire' })} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-secondary/15 text-secondary hover:bg-secondary/25 transition-colors" title="Fire player">Fire</button>
          </>
        )}
        {fired && (
          <button onClick={() => setConfirmAction({ player, action: 'reinstate' })} className="px-2.5 py-1.5 rounded-md text-xs font-medium bg-success/15 text-success hover:bg-success/25 transition-colors" title="Reinstate player">Reinstate</button>
        )}
      </>
    )
  }

  const applyPlayerAction = async () => {
    if (!confirmAction) return
    const { player, action } = confirmAction
    setProcessingAction(true)
    try {
      const res = await fetch('/api/admin/players', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: player.user_id || player.id, action }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast(data.error || 'Failed to update player status')
        return
      }
      // Reflect the new status locally so the badge/actions update immediately.
      setPlayers((prev) => prev.map((p) =>
        (p.user_id || p.id) === (player.user_id || player.id)
          ? { ...p, status: data.status }
          : p
      ))
      setConfirmAction(null)
    } catch (err: any) {
      toast(`Error: ${err.message}`)
    } finally {
      setProcessingAction(false)
    }
  }
  // Distinct players with a currently-active injury record (from the real
  // `injuries` table the physio maintains) — NOT the same as
  // user_profiles.status === 'injured', which is a separate, manually-set
  // field that can drift out of sync with actual injury records.
  const [activeInjuryPlayerIds, setActiveInjuryPlayerIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    const loadActiveInjuries = async () => {
      try {
        const response = await fetch('/api/admin/injuries', { cache: 'no-store' })
        if (response.ok) {
          const data = await response.json()
          const ids = new Set<string>((data.injuries || []).map((i: any) => i.player_id).filter(Boolean))
          setActiveInjuryPlayerIds(ids)
        }
      } catch (error) {
        console.error('Error fetching active injuries:', error)
      }
    }
    loadActiveInjuries()
  }, [])

  // Load club captain status for players
  const loadClubCaptainStatus = async (playersList: Player[]) => {
    try {
      const statusMap: Record<string, boolean> = {}
      
      // Check club captain status for each player
      await Promise.all(
        playersList.map(async (player) => {
          const playerId = player.user_id || player.id
          if (!playerId) return
          
          try {
            const response = await fetch(`/api/players/${playerId}/club-captain`)
            if (response.ok) {
              const data = await response.json()
              statusMap[playerId] = data.isClubCaptain || false
            }
          } catch (error) {
            console.error(`Error checking club captain status for ${playerId}:`, error)
          }
        })
      )
      
      setClubCaptainStatus(statusMap)
    } catch (error) {
      console.error('Error loading club captain status:', error)
    }
  }

  // Toggle club captain status
  const toggleClubCaptain = async (player: Player) => {
    const playerId = player.user_id || player.id
    if (!playerId) return
    
    setTogglingClubCaptain(playerId)
    
    try {
      const isCurrentlyClubCaptain = clubCaptainStatus[playerId] || false
      
      if (isCurrentlyClubCaptain) {
        // Remove club captain role
        const response = await fetch(`/api/players/${playerId}/club-captain`, {
          method: 'DELETE',
        })
        
        if (response.ok) {
          setClubCaptainStatus(prev => ({ ...prev, [playerId]: false }))
          toast(`${player.name} is no longer a club captain`)
        } else {
          const error = await response.json()
          toast(`Failed to remove club captain role: ${error.error || 'Unknown error'}`)
        }
      } else {
        // Promote to club captain
        const response = await fetch(`/api/players/${playerId}/club-captain`, {
          method: 'POST',
        })
        
        if (response.ok) {
          setClubCaptainStatus(prev => ({ ...prev, [playerId]: true }))
          toast(`${player.name} is now a club captain. They will see the club captain dashboard when they log in.`)
        } else {
          const error = await response.json()
          toast(`Failed to promote to club captain: ${error.error || 'Unknown error'}`)
        }
      }
    } catch (error: any) {
      console.error('Error toggling club captain:', error)
      toast(`Error: ${error.message || 'Failed to update club captain status'}`)
    } finally {
      setTogglingClubCaptain(null)
    }
  }
  
  const loadData = useCallback(async () => {
    const supabase = createClient()
    const { data: { user: authUser } } = await supabase.auth.getUser()
    
    if (!authUser) {
      setLoading(false)
      return
    }

    // Get user profile
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('user_id', authUser.id)
      .single()
    
      if (profile) {
        setUser(profile)
        
        // The roster is a management feature for owners, team managers, and coaches.
        if (PLAYER_ROSTER_ROLES.includes(profile.role as typeof PLAYER_ROSTER_ROLES[number])) {
          try {
            console.log('Fetching players from API route for admin user...', profile.role)
            // For admin/coach, try API route first
            const response = await fetch('/api/admin/players', {
              cache: 'no-store', // Ensure fresh data
            })
            console.log('Players API response status:', response.status)
            if (response.ok) {
              const data = await response.json()
              console.log('Players fetched:', data.players?.length || 0, 'players')
              if (data.players && data.players.length > 0) {
                console.log('Sample player:', data.players[0])
              }
              setPlayers(data.players || [])
            } else {
              const errorData = await response.json()
              console.error('Error from players API:', errorData)
              // Show user-friendly error message
              if (errorData.error?.includes('SUPABASE_SERVICE_ROLE_KEY')) {
                toast('Configuration Error: The SUPABASE_SERVICE_ROLE_KEY environment variable is not set in Vercel. Please check your deployment settings.')
              } else if (errorData.error) {
                console.error('API Error Details:', errorData)
              }
              // Fallback to direct query
              const { data: playersData } = await supabase
                .from('user_profiles')
                .select('*')
                .eq('role', 'player')
              if (playersData) {
                console.log('Using fallback query, got', playersData.length, 'players')
                const playersList = playersData as Player[]
                setPlayers(playersList)
                
                // Load club captain status for all players (admin only)
                if (profile.role === 'admin' && playersList.length > 0) {
                  await loadClubCaptainStatus(playersList)
                }
              }
            }
          } catch (error) {
            console.error('Error fetching players:', error)
            // Fallback to direct query
            const { data: playersData } = await supabase
              .from('user_profiles')
              .select('*')
              .eq('role', 'player')
            if (playersData) {
              console.log('Using fallback query after error, got', playersData.length, 'players')
              const playersList = playersData as Player[]
              setPlayers(playersList)
              
              // Load club captain status for all players (admin only)
              if (profile.role === 'admin' && playersList.length > 0) {
                await loadClubCaptainStatus(playersList)
              }
            }
          }
        }
      }
      
      setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Lock background scroll while any modal is open, so the page behind can't scroll freely
  const anyModalOpen =
    showAddModal || showImportModal || showEditModal || showViewModal ||
    showGymMetricsModal || !!confirmAction
  useEffect(() => {
    if (!anyModalOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [anyModalOpen])

  // Initialise the edit-only registration fields (migration 076) when the Edit
  // modal opens for a player.
  useEffect(() => {
    if (showEditModal && selectedPlayer) {
      const sp: any = selectedPlayer
      setEditSecondary(sp.secondary_squad_age_group ? `${sp.secondary_squad_age_group}:${sp.secondary_squad_gender || 'male'}` : '')
      setEditBioNote(sp.bio_band_note || '')
      setEditRosterOnly(!!sp.roster_only)
    }
  }, [showEditModal, selectedPlayer])

  // Load club captain status when players are loaded and user is admin
  useEffect(() => {
    if (user?.role === 'admin' && players.length > 0) {
      loadClubCaptainStatus(players)
    }
  }, [players, user?.role])

  const handleAddPlayer = async () => {
    setSaving(true)
    try {
      const response = await fetch('/api/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...playerForm, roster_only: addRosterOnly }),
      })

      if (!response.ok) {
        const error = await response.json()
        // The API returns { error: "<reason>" } — surface that reason so the
        // user knows why (e.g. email already in use, role limit reached).
        throw new Error(error.error || error.message || 'Failed to add player')
      }

      const result = await response.json()
      const supabase = createClient()
      const { data: playersData } = await supabase.from('user_profiles').select('*').eq('role', 'player')
      if (playersData) setPlayers(playersData as Player[])
      setShowAddModal(false)

      // The API attempts to email the player their login details. If that
      // failed (no email provider configured, bad address, provider
      // outage), fall back to showing the temp password here so the
      // manager can still hand it over manually — the account exists
      // either way, only the delivery method differs.
      if (result?.data?.emailSent) {
        toast('Player added successfully! A welcome email with their login details has been sent.')
      } else {
        const reason = result?.data?.emailError ? ` (${result.data.emailError})` : ''
        toast(
          `Player added successfully! Could not send a welcome email${reason}.\n\n` +
          `Share these sign-in details with them directly:\n` +
          `Email: ${playerForm.email}\nTemporary password: ${result?.data?.tempPassword || '(unavailable)'}`
        )
      }
    } catch (error: any) {
      console.error('Error adding player:', error)
      toast(`Error: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  const handleUpdatePlayer = async () => {
    if (!selectedPlayer) return
    setSaving(true)
    try {

      const playerId = selectedPlayer.user_id || selectedPlayer.id
      
      // Use API route to update player (bypasses RLS)
      const response = await fetch(`/api/players/${playerId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: playerForm.name,
          email: playerForm.email,
          phone: playerForm.phone,
          position: playerForm.position,
          category: playerForm.category,
          gender: playerForm.gender || undefined,
          jersey_number: playerForm.jersey_number ? parseInt(playerForm.jersey_number) : undefined,
          date_of_birth: playerForm.date_of_birth || undefined,
          height_cm: playerForm.height_cm ? parseInt(playerForm.height_cm) : undefined,
          weight_kg: playerForm.weight_kg ? parseFloat(playerForm.weight_kg) : undefined,
          status: playerForm.status,
          id_number: playerForm.id_number,
          guardian_name: playerForm.guardian_name,
          guardian_relationship: playerForm.guardian_relationship,
          guardian_phone: playerForm.guardian_phone,
          guardian_email: playerForm.guardian_email,
          secondary_squad_age_group: editSecondary ? editSecondary.split(':')[0] : null,
          secondary_squad_gender: editSecondary ? editSecondary.split(':')[1] : null,
          bio_band_note: editBioNote,
          roster_only: editRosterOnly,
        }),
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || 'Failed to update player')
      }

      // Reload players using the same method as initial load
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      
      if (authUser) {
        const { data: profile } = await supabase
          .from('user_profiles')
          .select('role')
          .eq('user_id', authUser.id)
          .single()
        
        if (profile && PLAYER_ROSTER_ROLES.includes(profile.role as typeof PLAYER_ROSTER_ROLES[number])) {
          // Use API route for admin/coach/data_admin (same as initial load)
          try {
            const response = await fetch('/api/admin/players', {
              cache: 'no-store',
            })
            if (response.ok) {
              const data = await response.json()
              setPlayers(data.players || [])
            } else {
              // Fallback to direct query
              const { data: playersData } = await supabase
                .from('user_profiles')
                .select('*')
                .eq('role', 'player')
              if (playersData) setPlayers(playersData as Player[])
            }
          } catch (error) {
            console.error('Error reloading players:', error)
            // Fallback to direct query
            const { data: playersData } = await supabase
              .from('user_profiles')
              .select('*')
              .eq('role', 'player')
            if (playersData) setPlayers(playersData as Player[])
          }
        } else {
          // For other roles, use direct query
          const { data: playersData } = await supabase
            .from('user_profiles')
            .select('*')
            .eq('role', 'player')
          if (playersData) setPlayers(playersData as Player[])
        }
      }
      
      setShowEditModal(false)
      toast('Player updated successfully!')
    } catch (error: any) {
      console.error('Error updating player:', error)
      toast(`Error: ${error.message}`)
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <Layout pageTitle="Players">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-tm-secondary"></div>
        </div>
      </Layout>
    )
  }

  if (!user) return null

  if (!PLAYER_ROSTER_ROLES.includes(user.role as typeof PLAYER_ROSTER_ROLES[number])) {
    return (
      <Layout pageTitle="Players">
        <Card>
          <div className="py-10 text-center">
            <AlertCircle className="mx-auto mb-3 h-10 w-10 text-warning" />
            <h2 className="text-lg font-semibold text-tm-text-1">Roster access restricted</h2>
            <p className="mt-2 text-sm text-tm-text-3">
              The player roster is available only to owners, team managers, coaches, and assistant coaches.
            </p>
          </div>
        </Card>
      </Layout>
    )
  }

  const totalPlayers = players.length
  const injuredPlayers = players.filter((p) => activeInjuryPlayerIds.has(p.user_id || p.id)).length
  // "Available" = active status AND not carrying an active injury. A player
  // can have status 'active' and still be injured (the injuries table is
  // separate from status), so without excluding injuries the count read as
  // the whole squad even when players were hurt.
  const availablePlayers = players.filter(
    (p) => p.status === 'active' && !activeInjuryPlayerIds.has(p.user_id || p.id)
  ).length

  const filteredPlayers = players.filter((player) => {
    const matchesSearch = player.name.toLowerCase().includes(searchTerm.toLowerCase()) || (player.position || '').toLowerCase().includes(searchTerm.toLowerCase()) || player.email.toLowerCase().includes(searchTerm.toLowerCase())
    const matchesFilter = filterStatus === 'all' || player.status === filterStatus
    const matchesSquad = squadFilter === 'all' || (player.squad || player.squad_age_group || player.age_group) === squadFilter
    return matchesSearch && matchesFilter && matchesSquad
  })

  const positions = [
    // Forwards (the pack)
    { value: 'loosehead_prop', label: 'Loosehead Prop', category: 'forwards' },
    { value: 'hooker', label: 'Hooker', category: 'forwards' },
    { value: 'tighthead_prop', label: 'Tighthead Prop', category: 'forwards' },
    { value: 'lock', label: 'Lock', category: 'forwards' },
    { value: 'blindside_flanker', label: 'Blindside Flanker', category: 'forwards' },
    { value: 'openside_flanker', label: 'Openside Flanker', category: 'forwards' },
    { value: '8th_man', label: 'Number Eight', category: 'forwards' },
    // Backs
    { value: 'scrum_half', label: 'Scrum Half', category: 'backs' },
    { value: 'fly_half', label: 'Fly Half', category: 'backs' },
    { value: 'inside_center', label: 'Inside Center', category: 'backs' },
    { value: 'outside_center', label: 'Outside Center', category: 'backs' },
    { value: 'left_wing', label: 'Left Wing', category: 'backs' },
    { value: 'right_wing', label: 'Right Wing', category: 'backs' },
    { value: 'full_back', label: 'Full-Back', category: 'backs' },
  ]

  return (
    <Layout pageTitle="Players">
      <div className="space-y-5">
        <PageHeader
          title="Player management"
          subtitle="Manage and view all players"
          actions={
            <>
              <Button variant="secondary" icon={RefreshCw} onClick={loadData}>
                Refresh
              </Button>
              {(user?.role === 'coach' || user?.role === 'asst_coach' || user?.role === 'admin' || user?.role === 'data_admin') && (
                <>
                  <Button variant="secondary" icon={Upload} onClick={() => setShowImportModal(true)}>
                    Import
                  </Button>
                  <Button
                    icon={UserPlus}
                    onClick={() => {
                      setPlayerForm({ name: '', email: '', phone: '', position: '', category: 'forwards', gender: '', jersey_number: '', date_of_birth: '', height_cm: '', weight_kg: '', status: 'active', id_number: '', guardian_name: '', guardian_relationship: '', guardian_phone: '', guardian_email: '', benchPressPB: '', squatPB: '', deadliftPB: '', pullUpPB: '' })
                      setShowAddModal(true)
                    }}
                  >
                    Add player
                  </Button>
                </>
              )}
            </>
          }
        />

        <StatGrid cols={3}>
          <ConceptStatCard
            label="Total players"
            value={totalPlayers}
            meta="All registered players"
            icon={Users}
            iconBgColor="rgba(91, 163, 217, 0.12)"
            iconTextColor="#5BA3D9"
          />
          <ConceptStatCard
            label="Available players"
            value={`${availablePlayers} (${Math.round((availablePlayers / totalPlayers) * 100) || 0}%)`}
            meta="Active and fit to play"
            icon={CheckCircle}
            iconBgColor="rgba(45, 184, 138, 0.12)"
            iconTextColor="#2DB88A"
          />
          <ConceptStatCard
            label="Injured players"
            value={injuredPlayers}
            valueColor="#E05757"
            meta="Out with injury"
            icon={AlertCircle}
            iconBgColor="rgba(224, 87, 87, 0.12)"
            iconTextColor="#E05757"
          />
        </StatGrid>

        <Card>
          <div className="flex flex-col md:flex-row gap-3">
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-tm-text-3 w-[18px] h-[18px]" />
              <input type="text" placeholder="Search by name, position, or email..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="tm-input pl-10" />
            </div>
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 text-tm-text-3 w-[18px] h-[18px] pointer-events-none z-10" />
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="tm-select pl-10 pr-8 appearance-none md:w-48">
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="injured">Injured</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
            {(() => {
              // Only offer squads that actually exist in the roster.
              const squads = Array.from(new Set(players.map((p) => p.squad || p.squad_age_group || p.age_group).filter(Boolean))) as string[]
              if (squads.length === 0) return null
              return (
                <div className="relative">
                  <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 text-tm-text-3 w-[18px] h-[18px] pointer-events-none z-10" />
                  <select value={squadFilter} onChange={(e) => setSquadFilter(e.target.value)} className="tm-select pl-10 pr-8 appearance-none md:w-48">
                    <option value="all">All Squads</option>
                    {squads.map((s) => (<option key={s} value={s}>{s}</option>))}
                  </select>
                </div>
              )
            })()}
          </div>
        </Card>

        <Card padded={false}>
          <div className="md:hidden divide-y divide-tm-border">
            {filteredPlayers.length === 0 ? (
              <div className="px-4 py-8 text-center text-tm-text-3">No players found</div>
            ) : (
              filteredPlayers.map((player) => (
                <div key={player.id} className="p-4 space-y-3">
                  <div className="flex items-center gap-3">
                    {player.profile_picture_url ? (
                      <img
                        src={player.profile_picture_url}
                        alt={player.name}
                        className="w-10 h-10 rounded-full object-cover flex-shrink-0 border-2"
                        style={{ borderColor: 'var(--acc, #5BA3D9)' }}
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-tm-secondary flex items-center justify-center text-tm-on-secondary font-bold">
                        {player.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <p className="font-semibold text-tm-text-1">{player.name}</p>
                      {player.player_number_display && (
                        <p className="text-xs font-mono text-tm-secondary">{player.player_number_display}</p>
                      )}
                      <p className="text-sm text-tm-text-3">{player.email}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="px-2 py-1 rounded-full bg-tm-surface-hover text-tm-text-1 capitalize">
                      {formatPlayerPosition(player.position)}
                    </span>
                    {(player.squad || player.squad_age_group || player.age_group) && (
                      <span className="px-2 py-1 rounded-full font-semibold bg-tm-secondary/10 text-tm-secondary">
                        {player.squad || player.squad_age_group || player.age_group}
                      </span>
                    )}
                    <span className={`px-2 py-1 rounded-full font-medium ${
                      player.status === 'active'
                        ? 'bg-success/10 text-success'
                        : player.status === 'injured'
                        ? 'bg-[#E05757]/10 text-[#E05757]'
                        : 'bg-warning/10 text-warning'
                    }`}>
                      {player.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-3 text-sm text-tm-text-3">
                    <div>
                      <p className="text-xs text-tm-text-3">Games</p>
                      <p className="font-semibold text-tm-text-1">{player.games_played || 0}</p>
                    </div>
                    <div>
                      <p className="text-xs text-tm-text-3">Tries</p>
                      <p className="font-semibold text-tm-text-1">{player.tries || 0}</p>
                    </div>
                    <div>
                      <p className="text-xs text-tm-text-3">Tackles</p>
                      <p className="font-semibold text-tm-text-1">{player.tackles || 0}</p>
                    </div>
                    <div>
                      <p className="text-xs text-tm-text-3">Attendance</p>
                      <p className="font-semibold text-tm-text-1"><AttendanceStat player={player} /></p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => { setSelectedPlayer(player); setShowViewModal(true) }} className="p-2 text-tm-secondary hover:bg-tm-surface-hover rounded-lg transition-colors" title="View Details">
                      <Eye className="w-4 h-4" />
                    </button>
                    {(user?.role === 'coach' || user?.role === 'asst_coach' || user?.role === 'admin' || user?.role === 'data_admin') && (
                      <>
                        <button onClick={() => { setSelectedPlayer(player); const pos = positions.find(p => p.value === player.position); setPlayerForm({ name: player.name, email: player.email, phone: player.phone || '', position: player.position || '', category: (pos?.category === 'forwards' || pos?.category === 'backs') ? pos.category : ('forwards' as 'forwards' | 'backs'), gender: (player.gender as '' | 'male' | 'female') || '', jersey_number: '', date_of_birth: '', height_cm: '', weight_kg: '', status: player.status, id_number: (player as any).id_number || '', guardian_name: (player as any).guardian_name || '', guardian_relationship: (player as any).guardian_relationship || '', guardian_phone: (player as any).guardian_phone || '', guardian_email: (player as any).guardian_email || '', benchPressPB: '', squatPB: '', deadliftPB: '', pullUpPB: '' }); setShowEditModal(true) }} className="p-2 text-info hover:bg-info/10 rounded-lg transition-colors" title="Edit Player">
                          <Edit className="w-4 h-4" />
                        </button>
                        <button onClick={async () => {
                          setSelectedPlayerForGym(player)
                          const playerId = player.user_id || player.id
                          try {
                            const { db } = await import('@/lib/db-helpers')
                            const gymStats = await db.getPlayerGymStats(playerId)
                            setGymMetricsForm({
                              benchPressPB: gymStats.benchPressPB?.toString() || '',
                              squatPB: gymStats.squatPB?.toString() || '',
                              deadliftPB: gymStats.deadliftPB?.toString() || '',
                              pullUpPB: gymStats.pullUpPB?.toString() || '',
                            })
                          } catch (error) {
                            setGymMetricsForm({ benchPressPB: '', squatPB: '', deadliftPB: '', pullUpPB: '' })
                          }
                          setShowGymMetricsModal(true)
                        }} className="p-2 text-warning hover:bg-warning/10 rounded-lg transition-colors" title="Update Gym Metrics">
                          <Dumbbell className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    {user?.role === 'admin' && (
                      <button
                        onClick={() => toggleClubCaptain(player)}
                        disabled={togglingClubCaptain === (player.user_id || player.id)}
                        className={`p-2 rounded-lg transition-colors ${
                          clubCaptainStatus[player.user_id || player.id]
                            ? 'text-warning bg-warning/15 hover:bg-warning/25'
                            : 'text-tm-text-3 hover:bg-tm-surface-hover'
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                        title={clubCaptainStatus[player.user_id || player.id] ? 'Remove Club Captain' : 'Make Club Captain'}
                      >
                        {togglingClubCaptain === (player.user_id || player.id) ? (
                          <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <Award className={`w-4 h-4 ${clubCaptainStatus[player.user_id || player.id] ? 'fill-current' : ''}`} />
                        )}
                      </button>
                    )}
                    {user?.role === 'admin' && renderLifecycleButtons(player)}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[1100px]">
              <thead className="bg-tm-surface-hover">
                <tr>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Player</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Number</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Position</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Status</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Games</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Tries</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Tackles</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Attendance</th>
                  <th className="px-6 py-4 text-left text-xs font-bold text-tm-text-1 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tm-border">
                {filteredPlayers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-6 py-12 text-center text-tm-text-3">No players found</td>
                  </tr>
                ) : (
                  filteredPlayers.map((player) => (
                    <tr key={player.id} className="hover:bg-tm-surface-hover transition-colors cursor-pointer">
                      <td className="px-6 py-4">
                        <div className="flex items-center space-x-3">
                          {player.profile_picture_url ? (
                            <img
                              src={player.profile_picture_url}
                              alt={player.name}
                              className="w-10 h-10 rounded-full object-cover flex-shrink-0 border-2"
                              style={{ borderColor: 'var(--acc, #5BA3D9)' }}
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-tm-secondary flex items-center justify-center text-tm-on-secondary font-bold">
                              {player.name.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <p className="font-medium text-tm-text-1">{player.name}</p>
                            <p className="text-sm text-tm-text-3">{player.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm font-mono text-tm-secondary whitespace-nowrap">{player.player_number_display || '—'}</td>
                      <td className="px-6 py-4 text-sm text-tm-text-3">
                        <span className="capitalize">{formatPlayerPosition(player.position)}</span>
                        {(player.squad || player.squad_age_group || player.age_group) && (
                          <span className="ml-2 inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-tm-secondary/10 text-tm-secondary align-middle">{player.squad || player.squad_age_group || player.age_group}</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-xs font-medium ${player.status === 'active' ? 'bg-success/10 text-success' : player.status === 'injured' ? 'bg-[#E05757]/10 text-[#E05757]' : 'bg-warning/10 text-warning'}`}>
                          {player.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-sm text-tm-text-3">{player.games_played || 0}</td>
                      <td className="px-6 py-4 text-sm text-tm-text-3">{player.tries || 0}</td>
                      <td className="px-6 py-4 text-sm text-tm-text-3">{player.tackles || 0}</td>
                      <td className="px-6 py-4 text-sm"><AttendanceStat player={player} /></td>
                      <td className="px-6 py-4">
                        <div className="flex items-center space-x-2 whitespace-nowrap">
                          <button onClick={() => { setSelectedPlayer(player); setShowViewModal(true) }} className="p-2 text-tm-secondary hover:bg-tm-surface-hover rounded-lg transition-colors" title="View Details">
                            <Eye className="w-4 h-4" />
                          </button>
                          {(user?.role === 'coach' || user?.role === 'asst_coach' || user?.role === 'admin' || user?.role === 'data_admin') && (
                            <>
                              <button onClick={() => { setSelectedPlayer(player); const pos = positions.find(p => p.value === player.position); setPlayerForm({ name: player.name, email: player.email, phone: player.phone || '', position: player.position || '', category: (pos?.category === 'forwards' || pos?.category === 'backs') ? pos.category : ('forwards' as 'forwards' | 'backs'), gender: (player.gender as '' | 'male' | 'female') || '', jersey_number: '', date_of_birth: '', height_cm: '', weight_kg: '', status: player.status, id_number: (player as any).id_number || '', guardian_name: (player as any).guardian_name || '', guardian_relationship: (player as any).guardian_relationship || '', guardian_phone: (player as any).guardian_phone || '', guardian_email: (player as any).guardian_email || '', benchPressPB: '', squatPB: '', deadliftPB: '', pullUpPB: '' }); setShowEditModal(true) }} className="p-2 text-info hover:bg-info/10 rounded-lg transition-colors" title="Edit Player">
                                <Edit className="w-4 h-4" />
                              </button>
                              <button onClick={async () => {
                                setSelectedPlayerForGym(player)
                                const playerId = player.user_id || player.id
                                try {
                                  const { db } = await import('@/lib/db-helpers')
                                  const gymStats = await db.getPlayerGymStats(playerId)
                                  setGymMetricsForm({
                                    benchPressPB: gymStats.benchPressPB?.toString() || '',
                                    squatPB: gymStats.squatPB?.toString() || '',
                                    deadliftPB: gymStats.deadliftPB?.toString() || '',
                                    pullUpPB: gymStats.pullUpPB?.toString() || '',
                                  })
                                } catch (error) {
                                  setGymMetricsForm({ benchPressPB: '', squatPB: '', deadliftPB: '', pullUpPB: '' })
                                }
                                setShowGymMetricsModal(true)
                              }} className="p-2 text-warning hover:bg-warning/10 rounded-lg transition-colors" title="Update Gym Metrics">
                                <Dumbbell className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          {user?.role === 'admin' && (
                            <button
                              onClick={() => toggleClubCaptain(player)}
                              disabled={togglingClubCaptain === (player.user_id || player.id)}
                              className={`p-2 rounded-lg transition-colors ${
                                clubCaptainStatus[player.user_id || player.id]
                                  ? 'text-warning bg-warning/15 hover:bg-warning/25'
                                  : 'text-tm-text-3 hover:bg-tm-surface-hover'
                              } disabled:opacity-50 disabled:cursor-not-allowed`}
                              title={clubCaptainStatus[player.user_id || player.id] ? 'Remove Club Captain' : 'Make Club Captain'}
                            >
                              {togglingClubCaptain === (player.user_id || player.id) ? (
                                <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                              ) : (
                                <Award className={`w-4 h-4 ${clubCaptainStatus[player.user_id || player.id] ? 'fill-current' : ''}`} />
                              )}
                            </button>
                          )}
                          {user?.role === 'admin' && renderLifecycleButtons(player)}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="rounded-[10px] border border-tm-border bg-tm-surface shadow-xl w-full max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 sm:p-6 border-b border-tm-border">
              <div className="flex items-center justify-between">
                <h3 className="text-2xl font-bold text-tm-text-1">Add New Player</h3>
                <button onClick={() => setShowAddModal(false)} className="modal-close-btn">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Name *</label>
                  <input type="text" value={playerForm.name} onChange={(e) => setPlayerForm({ ...playerForm, name: e.target.value })} className="tm-input" required />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Email {addRosterOnly ? '(optional)' : '*'}</label>
                  <input type="email" value={playerForm.email} onChange={(e) => setPlayerForm({ ...playerForm, email: e.target.value })} className="tm-input" required={!addRosterOnly} placeholder={addRosterOnly ? 'Leave blank — no login needed' : ''} />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Phone</label>
                  <input type="tel" value={playerForm.phone} onChange={(e) => setPlayerForm({ ...playerForm, phone: e.target.value })} className="tm-input" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Category *</label>
                  <select value={playerForm.category} onChange={(e) => { setPlayerForm({ ...playerForm, category: e.target.value as 'forwards' | 'backs', position: '' }) }} className="tm-input">
                    <option value="forwards">Forwards</option>
                    <option value="backs">Backs</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Gender</label>
                  <select value={playerForm.gender} onChange={(e) => setPlayerForm({ ...playerForm, gender: e.target.value as '' | 'male' | 'female' })} className="tm-input">
                    <option value="">Not set</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                  <p className="mt-1 text-xs text-tm-text-3">Used to place the player in the men&apos;s or women&apos;s squad.</p>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Position *</label>
                  <select value={playerForm.position} onChange={(e) => setPlayerForm({ ...playerForm, position: e.target.value })} className="tm-input" required>
                    <option value="">Select Position</option>
                    {positions.filter(p => p.category === playerForm.category).map(pos => (
                      <option key={pos.value} value={pos.value}>{pos.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Status</label>
                  <select value={playerForm.status} onChange={(e) => setPlayerForm({ ...playerForm, status: e.target.value })} className="tm-input">
                    <option value="active">Active</option>
                    <option value="injured">Injured</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              {/* Roster-only (login-less): minors/imports with no inbox. */}
              <label className="flex items-start gap-2 mt-4 text-sm text-tm-text-1 cursor-pointer">
                <input type="checkbox" checked={addRosterOnly} onChange={(e) => setAddRosterOnly(e.target.checked)} className="mt-0.5" />
                <span>Roster-only player (no login) — for minors or imports with no email. No account email is sent; staff manage the record. <span className="text-tm-text-3">Email becomes optional.</span></span>
              </label>
            </div>
            <div className="p-4 sm:p-6 border-t border-tm-border flex justify-end space-x-3">
              <button onClick={() => { setShowAddModal(false); setAddRosterOnly(false) }} className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors" disabled={saving}>
                Cancel
              </button>
              <button onClick={handleAddPlayer} className="px-6 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors flex items-center disabled:opacity-50 disabled:cursor-not-allowed" disabled={saving || !playerForm.name || (!addRosterOnly && !playerForm.email) || !playerForm.position}>
                <Save className="w-4 h-4 mr-2" />
                {saving ? 'Adding...' : 'Add Player'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showEditModal && selectedPlayer && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="rounded-[10px] border border-tm-border bg-tm-surface shadow-xl w-full max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 sm:p-6 border-b border-tm-border">
              <div className="flex items-center justify-between">
                <h3 className="text-2xl font-bold text-tm-text-1">Edit Player</h3>
                <button onClick={() => setShowEditModal(false)} className="modal-close-btn">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Name *</label>
                  <input type="text" value={playerForm.name} onChange={(e) => setPlayerForm({ ...playerForm, name: e.target.value })} className="tm-input" required />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Email *</label>
                  <input type="email" value={playerForm.email} onChange={(e) => setPlayerForm({ ...playerForm, email: e.target.value })} className="tm-input" required />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Phone</label>
                  <input type="tel" value={playerForm.phone} onChange={(e) => setPlayerForm({ ...playerForm, phone: e.target.value })} className="tm-input" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Status</label>
                  <select value={playerForm.status} onChange={(e) => setPlayerForm({ ...playerForm, status: e.target.value })} className="tm-input">
                    <option value="active">Active</option>
                    <option value="injured">Injured</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Gender</label>
                  <select value={playerForm.gender} onChange={(e) => setPlayerForm({ ...playerForm, gender: e.target.value as '' | 'male' | 'female' })} className="tm-input">
                    <option value="">Not set</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                  <p className="mt-1 text-xs text-tm-text-3">Sets the men&apos;s or women&apos;s squad.</p>
                </div>
              </div>

              {/* Registration details — data admin / admin only */}
              {(user?.role === 'data_admin' || user?.role === 'admin') && (
                <div className="mt-5 pt-4 border-t border-tm-border space-y-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-tm-text-3">Registration details</p>
                  <div>
                    <label className="block text-sm font-semibold text-tm-text-1 mb-2">ID / passport number</label>
                    <input type="text" value={playerForm.id_number} onChange={(e) => setPlayerForm({ ...playerForm, id_number: e.target.value })} placeholder="As on the National ID or passport" className="tm-input" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-tm-text-1 mb-2">Guardian / next of kin</label>
                      <input type="text" value={playerForm.guardian_name} onChange={(e) => setPlayerForm({ ...playerForm, guardian_name: e.target.value })} placeholder="Full name" className="tm-input" />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-tm-text-1 mb-2">Relationship</label>
                      <input type="text" value={playerForm.guardian_relationship} onChange={(e) => setPlayerForm({ ...playerForm, guardian_relationship: e.target.value })} placeholder="e.g. parent" className="tm-input" />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-tm-text-1 mb-2">Guardian phone</label>
                      <input type="tel" value={playerForm.guardian_phone} onChange={(e) => setPlayerForm({ ...playerForm, guardian_phone: e.target.value })} placeholder="Phone" className="tm-input" />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-tm-text-1 mb-2">Guardian email</label>
                      <input type="email" value={playerForm.guardian_email} onChange={(e) => setPlayerForm({ ...playerForm, guardian_email: e.target.value })} placeholder="Email (optional)" className="tm-input" />
                    </div>
                  </div>
                  <p className="text-xs text-tm-text-3">Guardian details are required for players under 18.</p>
                </div>
              )}

              {/* Squads & registration type — data admin / admin only (migration 076) */}
              {(user?.role === 'data_admin' || user?.role === 'admin') && (
                <div className="mt-5 pt-4 border-t border-tm-border space-y-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-tm-text-3">Squad registration</p>
                  <div>
                    <label className="block text-sm font-semibold text-tm-text-1 mb-2">Also registered in (dual registration)</label>
                    <select value={editSecondary} onChange={(e) => setEditSecondary(e.target.value)} className="tm-input">
                      <option value="">None — single squad</option>
                      {SQUAD_DEFS.map((s) => (
                        <option key={s.name} value={`${s.ageGroup}:${s.gender}`}>{s.name}</option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-tm-text-3">A second squad this player is officially part of — they appear on both rosters.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-tm-text-1 mb-2">Bio-banding note</label>
                    <input type="text" value={editBioNote} onChange={(e) => setEditBioNote(e.target.value)} placeholder="e.g. early maturer — review against age group" className="tm-input" />
                    <p className="mt-1 text-xs text-tm-text-3">Advisory note on physical maturity for relative-age reviews.</p>
                  </div>
                  <label className="flex items-start gap-2 text-sm text-tm-text-1 cursor-pointer">
                    <input type="checkbox" checked={editRosterOnly} onChange={(e) => setEditRosterOnly(e.target.checked)} className="mt-0.5" />
                    <span>Roster-only (no login) — managed by staff, no account email.</span>
                  </label>
                </div>
              )}
            </div>
            <div className="p-4 sm:p-6 border-t border-tm-border flex justify-end space-x-3">
              <button onClick={() => setShowEditModal(false)} className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors" disabled={saving}>
                Cancel
              </button>
              <button onClick={handleUpdatePlayer} className="px-6 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors flex items-center disabled:opacity-50 disabled:cursor-not-allowed" disabled={saving || !playerForm.name || !playerForm.email}>
                <Save className="w-4 h-4 mr-2" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showViewModal && selectedPlayer && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="rounded-[10px] border border-tm-border bg-tm-surface shadow-xl w-full max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 sm:p-6 border-b border-tm-border">
              <div className="flex items-center justify-between">
                <h3 className="text-2xl font-bold text-tm-text-1">Player Details</h3>
                <button onClick={() => setShowViewModal(false)} className="modal-close-btn">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 space-y-5">
              {/* Player header */}
              <div className="flex items-center gap-4">
                {selectedPlayer.profile_picture_url ? (
                  <img
                    src={selectedPlayer.profile_picture_url}
                    alt={selectedPlayer.name}
                    className="w-16 h-16 rounded-full object-cover flex-shrink-0 border-2"
                    style={{ borderColor: 'var(--acc, #5BA3D9)' }}
                  />
                ) : (
                  <div className="w-16 h-16 rounded-full flex items-center justify-center font-bold text-xl flex-shrink-0"
                       style={{ background: 'var(--acc, #5BA3D9)', color: 'var(--btn-txt, #080F1C)' }}>
                    {selectedPlayer.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <div>
                  <h4 className="text-xl font-bold text-tm-text-1">{selectedPlayer.name}</h4>
                  {selectedPlayer.player_number_display && (
                    <p className="text-sm font-mono text-tm-secondary">Player No. {selectedPlayer.player_number_display}</p>
                  )}
                  {(selectedPlayer.squad || selectedPlayer.squad_age_group || selectedPlayer.age_group) && (
                    <p className="text-sm text-tm-text-3">Squad: <span className="font-semibold text-tm-secondary">{selectedPlayer.squad || selectedPlayer.squad_age_group || selectedPlayer.age_group}</span></p>
                  )}
                  <p className="text-sm text-tm-text-3">{selectedPlayer.email}</p>
                  {selectedPlayer.phone && <p className="text-sm text-tm-text-3">{selectedPlayer.phone}</p>}
                </div>
              </div>

              {/* Position feature block — renders the same "player card"
                  design used everywhere else in the app (pitch view, squad
                  selection), so every player is represented consistently
                  rather than a raw cropped photo or a generic illustration.
                  PlayerCard itself falls back to initials when no photo has
                  been uploaded, so this never looks broken. */}
              <div className="flex items-center gap-5 rounded-xl p-4 border"
                   style={{ background: 'var(--p7, #112035)', borderColor: 'var(--b1, rgba(255,255,255,0.07))' }}>
                <PlayerCard
                  name={selectedPlayer.name}
                  photoUrl={selectedPlayer.profile_picture_url}
                  position={selectedPlayer.position || ''}
                  number={selectedPlayer.jersey_number ?? null}
                  size="lg"
                  className="flex-shrink-0 drop-shadow-lg"
                />
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-widest mb-1"
                     style={{ color: 'var(--t3, #506478)' }}>Position</p>
                  <p className="text-lg font-bold capitalize mb-1"
                     style={{ color: 'var(--t1, #EDF2F8)' }}>
                    {formatPlayerPosition(selectedPlayer.position)}
                  </p>
                  {selectedPlayer.position === 'fly_half' && (
                    <p className="text-xs" style={{ color: 'var(--acc, #5BA3D9)' }}>
                      Playmaker · #10 · Decision-maker
                    </p>
                  )}
                  <span className={`mt-2 inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${
                    selectedPlayer.status === 'active'
                      ? 'bg-success/10 text-success'
                      : selectedPlayer.status === 'injured'
                      ? 'bg-[#E05757]/10 text-[#E05757]'
                      : 'bg-warning/10 text-warning'
                  }`}>
                    {selectedPlayer.status}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-4 pt-1 border-t border-tm-border">
                <div>
                  <p className="text-sm text-tm-text-3">Games Played</p>
                  <p className="font-semibold text-tm-text-1">{selectedPlayer.games_played || 0}</p>
                </div>
                <div>
                  <p className="text-sm text-tm-text-3">Tries</p>
                  <p className="font-semibold text-tm-text-1">{selectedPlayer.tries || 0}</p>
                </div>
                <div>
                  <p className="text-sm text-tm-text-3">Tackles</p>
                  <p className="font-semibold text-tm-text-1">{selectedPlayer.tackles || 0}</p>
                </div>
                <div>
                  <p className="text-sm text-tm-text-3">Attendance</p>
                  <p className="font-semibold text-tm-text-1"><AttendanceStat player={selectedPlayer} /></p>
                </div>
              </div>

              {/* Registration details (read) — data admin / admin only. */}
              {(user?.role === 'data_admin' || user?.role === 'admin') && ((selectedPlayer as any).id_number || (selectedPlayer as any).guardian_name) && (
                <div className="pt-4 border-t border-tm-border grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(selectedPlayer as any).id_number && (
                    <div>
                      <p className="text-sm text-tm-text-3">ID / passport number</p>
                      <p className="font-medium text-tm-text-1">{(selectedPlayer as any).id_number}</p>
                    </div>
                  )}
                  {(selectedPlayer as any).guardian_name && (
                    <div>
                      <p className="text-sm text-tm-text-3">Guardian / next of kin</p>
                      <p className="font-medium text-tm-text-1">
                        {(selectedPlayer as any).guardian_name}
                        {(selectedPlayer as any).guardian_relationship ? ` · ${(selectedPlayer as any).guardian_relationship}` : ''}
                      </p>
                      {((selectedPlayer as any).guardian_phone || (selectedPlayer as any).guardian_email) && (
                        <p className="text-sm text-tm-text-3">{[(selectedPlayer as any).guardian_phone, (selectedPlayer as any).guardian_email].filter(Boolean).join(' · ')}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Registration documents — data admin / admin only. Private files;
                  data admin verifies or rejects. */}
              {(user?.role === 'data_admin' || user?.role === 'admin') && (selectedPlayer.user_id || selectedPlayer.id) && (
                <div className="pt-4 border-t border-tm-border">
                  <div className="mb-3 flex items-center gap-2">
                    <FileText className="w-5 h-5 text-tm-secondary" />
                    <h4 className="font-semibold text-tm-text-1">Registration documents</h4>
                  </div>
                  <PlayerDocuments playerId={(selectedPlayer.user_id || selectedPlayer.id) as string} mode="staff" />
                </div>
              )}

              {/* Medical — admin/data_admin see the full record (read-only; the
                  physio edits), coaches see only safety flags. The API enforces
                  what each role gets. */}
              {(user?.role === 'data_admin' || user?.role === 'admin' || user?.role === 'coach' || user?.role === 'asst_coach') && (selectedPlayer.user_id || selectedPlayer.id) && (
                <div className="pt-4 border-t border-tm-border">
                  <div className="mb-3 flex items-center gap-2">
                    <HeartPulse className="w-5 h-5 text-tm-secondary" />
                    <h4 className="font-semibold text-tm-text-1">Medical</h4>
                  </div>
                  <PlayerMedical playerId={(selectedPlayer.user_id || selectedPlayer.id) as string} mode="staff" />
                </div>
              )}

              {/* Consents — admin/data_admin view + can record (e.g. from a paper form). */}
              {(user?.role === 'data_admin' || user?.role === 'admin') && (selectedPlayer.user_id || selectedPlayer.id) && (
                <div className="pt-4 border-t border-tm-border">
                  <div className="mb-3 flex items-center gap-2">
                    <FileSignature className="w-5 h-5 text-tm-secondary" />
                    <h4 className="font-semibold text-tm-text-1">Consent forms</h4>
                  </div>
                  <PlayerConsents playerId={(selectedPlayer.user_id || selectedPlayer.id) as string} mode="staff" />
                </div>
              )}
            </div>
            <div className="p-4 sm:p-6 border-t border-tm-border flex justify-end">
              <button onClick={() => setShowViewModal(false)} className="px-6 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showGymMetricsModal && selectedPlayerForGym && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="rounded-[10px] border border-tm-border bg-tm-surface shadow-xl w-full max-w-[95vw] sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 sm:p-6 border-b border-tm-border">
              <div className="flex items-center justify-between">
                <div className="flex items-center">
                  <Dumbbell className="w-6 h-6 text-primary mr-2" />
                  <h3 className="text-2xl font-bold text-tm-text-1">Update Gym Metrics - {selectedPlayerForGym.name}</h3>
                </div>
                <button onClick={() => { setShowGymMetricsModal(false); setSelectedPlayerForGym(null) }} className="modal-close-btn">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 space-y-6">
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                  Bench Press Personal Best (kg)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={gymMetricsForm.benchPressPB}
                  onChange={(e) => setGymMetricsForm({ ...gymMetricsForm, benchPressPB: e.target.value })}
                  className="tm-input"
                  placeholder="Enter weight in kg"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                  Squat Personal Best (kg)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={gymMetricsForm.squatPB}
                  onChange={(e) => setGymMetricsForm({ ...gymMetricsForm, squatPB: e.target.value })}
                  className="tm-input"
                  placeholder="Enter weight in kg"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                  Deadlift Personal Best (kg)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={gymMetricsForm.deadliftPB}
                  onChange={(e) => setGymMetricsForm({ ...gymMetricsForm, deadliftPB: e.target.value })}
                  className="tm-input"
                  placeholder="Enter weight in kg"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                  Pull-ups Personal Best (reps)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={gymMetricsForm.pullUpPB}
                  onChange={(e) => setGymMetricsForm({ ...gymMetricsForm, pullUpPB: e.target.value })}
                  className="tm-input"
                  placeholder="Enter number of reps"
                />
              </div>
            </div>
            <div className="p-6 border-t border-tm-border flex justify-end space-x-3">
              <button
                onClick={() => { setShowGymMetricsModal(false); setSelectedPlayerForGym(null) }}
                className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors"
                disabled={savingGymMetrics}
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setSavingGymMetrics(true)
                  try {
                    const playerId = selectedPlayerForGym.user_id || selectedPlayerForGym.id
                    
                    // Use API route to update gym stats (bypasses RLS)
                    const response = await fetch(`/api/players/${playerId}/gym-stats`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        benchPressPB: gymMetricsForm.benchPressPB && gymMetricsForm.benchPressPB.trim() !== '' ? parseFloat(gymMetricsForm.benchPressPB) : null,
                        squatPB: gymMetricsForm.squatPB && gymMetricsForm.squatPB.trim() !== '' ? parseFloat(gymMetricsForm.squatPB) : null,
                        deadliftPB: gymMetricsForm.deadliftPB && gymMetricsForm.deadliftPB.trim() !== '' ? parseFloat(gymMetricsForm.deadliftPB) : null,
                        pullUpPB: gymMetricsForm.pullUpPB && gymMetricsForm.pullUpPB.trim() !== '' ? parseInt(gymMetricsForm.pullUpPB) : null,
                      }),
                    })

                    if (!response.ok) {
                      const error = await response.json()
                      throw new Error(error.error || 'Failed to update gym metrics')
                    }

                    toast('Gym metrics updated successfully!')
                    setShowGymMetricsModal(false)
                    setSelectedPlayerForGym(null)
                  } catch (error: any) {
                    console.error('Error updating gym metrics:', error)
                    toast(`Error updating gym metrics: ${error.message}`)
                  } finally {
                    setSavingGymMetrics(false)
                  }
                }}
                className="px-6 py-2 bg-tm-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors flex items-center disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={savingGymMetrics}
              >
                <Save className="w-4 h-4 mr-2" />
                {savingGymMetrics ? 'Saving...' : 'Save Metrics'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Suspend / Fire / Reinstate confirmation */}
      {confirmAction && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] p-4">
          <div className="bg-tm-surface rounded-card shadow-large max-w-md w-full border border-tm-border">
            <div className="p-6 border-b border-tm-border">
              <h3 className="text-xl font-bold text-tm-text-1">
                {confirmAction.action === 'suspend' ? 'Suspend Player' : confirmAction.action === 'fire' ? 'Fire Player' : 'Reinstate Player'}
              </h3>
            </div>
            <div className="p-6 text-sm text-tm-text-2 leading-relaxed">
              {confirmAction.action === 'suspend' && <>Are you sure you want to <strong className="text-tm-text-1">suspend</strong> <strong className="text-tm-text-1">{confirmAction.player.name}</strong>? They will lose access to the system until reinstated.</>}
              {confirmAction.action === 'fire' && <>Are you sure you want to <strong className="text-tm-text-1">permanently fire</strong> <strong className="text-tm-text-1">{confirmAction.player.name}</strong>? Their account will be disabled immediately.</>}
              {confirmAction.action === 'reinstate' && <>Reinstate <strong className="text-tm-text-1">{confirmAction.player.name}</strong>? They will regain access to the system.</>}
            </div>
            <div className="p-6 border-t border-tm-border flex justify-end gap-3">
              <button onClick={() => setConfirmAction(null)} disabled={processingAction} className="px-5 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors disabled:opacity-50">Cancel</button>
              <button
                onClick={applyPlayerAction}
                disabled={processingAction}
                className={`px-5 py-2 rounded-[6px] font-semibold text-white transition-colors disabled:opacity-50 ${
                  confirmAction.action === 'reinstate' ? 'bg-success hover:opacity-90' : confirmAction.action === 'suspend' ? 'bg-warning hover:opacity-90' : 'bg-secondary hover:opacity-90'
                }`}
              >
                {processingAction ? 'Working…' : confirmAction.action === 'suspend' ? 'Suspend' : confirmAction.action === 'fire' ? 'Fire' : 'Reinstate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportModal && (
        <ImportPlayersModal
          onClose={() => setShowImportModal(false)}
          onImported={loadData}
          existingPlayers={players as any}
        />
      )}
    </Layout>
  )
}
