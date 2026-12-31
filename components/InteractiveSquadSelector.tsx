'use client'

import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Users, RotateCcw, Save, Undo2, AlertTriangle, Info } from 'lucide-react'
import {
  DndContext,
  pointerWithin,
  rectIntersection,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  DragOverlay,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  PitchBackdrop,
  PlayerCard,
  EmptySlot,
  FORWARDS_SLOTS,
  BACKS_SLOTS,
  SEVENS_SLOTS,
  SEVENS_FORWARD_SLOTS,
  SLUG_TO_SLOTS,
  slugCategory,
  codeForSlug,
  type Selection,
  type SlotMap,
} from './TeamPitchView'
import SubstitutionPanel from './SubstitutionPanel'
import type { PlayerRating, PlayerStats } from '../lib/playerRating'

interface Player {
  user_id: string
  name: string
  profile_picture_url?: string | null
  players: { position: string; jersey_number?: number }
}

interface TeamSelection {
  player_id: string
  position?: string
  jersey_number?: number
  is_starting: boolean
  is_substitute: boolean
  is_captain?: boolean
  is_assistant_captain?: boolean
}

export type RatingWithStats = PlayerRating & { stats: PlayerStats }

interface SquadSelectorProps {
  availablePlayers: Player[]
  teamSelections: Map<string, TeamSelection>
  onSelectionChange: (selections: Map<string, TeamSelection>) => void
  onSave?: () => void
  format?: 'fifteens' | 'sevens'
  pitchBackgroundImage?: string
  /** Bench size — configurable per club. */
  benchLimit?: number
  injuredPlayerIds?: string[]
  /** player_id -> 'available' | 'unavailable' (per-fixture availability). */
  availabilityById?: Record<string, string | null | undefined>
}

type Category = 'forwards' | 'backs'
type Zone = 'tray' | 'bench' | `slot-${number}`

const FORWARD_SLOT_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8]
const BACK_SLOT_NUMBERS = [9, 10, 11, 12, 13, 14, 15]

export default function InteractiveSquadSelector({
  availablePlayers,
  teamSelections,
  onSelectionChange,
  onSave,
  format = 'fifteens',
  pitchBackgroundImage,
  benchLimit,
  injuredPlayerIds = [],
  availabilityById = {},
}: SquadSelectorProps) {
  const isSevens = format === 'sevens'
  const maxStarting = isSevens ? 7 : 15
  const bench = benchLimit ?? (isSevens ? 5 : 8)

  const [category, setCategory] = useState<Category>('forwards')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null) // tap-to-place
  const [toast, setToast] = useState<string | null>(null)
  const [ratings, setRatings] = useState<Record<string, RatingWithStats>>({})
  const [pending, setPending] = useState<null | { incomingId: string; outgoingId: string; slot: number }>(null)

  // Undo stack + initial snapshot for reset.
  const initialRef = useRef<Map<string, TeamSelection> | null>(null)
  const undoStack = useRef<Map<string, TeamSelection>[]>([])
  const [undoDepth, setUndoDepth] = useState(0)
  useEffect(() => {
    if (initialRef.current === null) initialRef.current = new Map(teamSelections)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const playerById = useMemo(() => {
    const m = new Map<string, Player>()
    for (const p of availablePlayers) m.set(p.user_id, p)
    return m
  }, [availablePlayers])

  const injuredSet = useMemo(() => new Set(injuredPlayerIds), [injuredPlayerIds])
  const flagFor = useCallback((id: string): 'injured' | 'unavailable' | null => {
    if (injuredSet.has(id)) return 'injured'
    if ((availabilityById[id] || '').toLowerCase() === 'unavailable') return 'unavailable'
    return null
  }, [injuredSet, availabilityById])

  // Fetch real ratings for the whole available pool (compared within position group).
  useEffect(() => {
    const ids = availablePlayers.map((p) => p.user_id)
    if (ids.length === 0) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/players/ratings?playerIds=${encodeURIComponent(ids.join(','))}`)
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && data?.ratings) setRatings(data.ratings)
      } catch { /* ratings are advisory; ignore fetch errors */ }
    })()
    return () => { cancelled = true }
  }, [availablePlayers])

  const showToast = (msg: string) => {
    setToast(msg)
    window.clearTimeout((showToast as any)._t)
    ;(showToast as any)._t = window.setTimeout(() => setToast(null), 3200)
  }

  // ---- Derive the current layout from selections ----------------------------
  const layout = useMemo(() => {
    const startersBySlot: Record<number, string> = {}
    const slotOf = new Map<string, number>()
    const benchIds: string[] = []
    const unplaced: string[] = []

    for (const [pid, sel] of teamSelections) {
      if (sel.is_substitute) { benchIds.push(pid); continue }
      if (sel.is_starting) {
        const n = sel.jersey_number
        if (n && n >= 1 && n <= maxStarting && !startersBySlot[n]) {
          startersBySlot[n] = pid; slotOf.set(pid, n)
        } else {
          unplaced.push(pid)
        }
      }
    }
    // Place any unplaced starters into a free slot, preferring their natural one.
    const allSlots = isSevens ? [1, 2, 3, 4, 5, 6, 7] : [...FORWARD_SLOT_NUMBERS, ...BACK_SLOT_NUMBERS]
    for (const pid of unplaced) {
      const pos = playerById.get(pid)?.players.position
      const preferred = SLUG_TO_SLOTS[pos || ''] || []
      const slot =
        preferred.find((n) => allSlots.includes(n) && !startersBySlot[n]) ||
        allSlots.find((n) => !startersBySlot[n])
      if (slot != null) { startersBySlot[slot] = pid; slotOf.set(pid, slot) }
    }
    const starterCount = Object.keys(startersBySlot).length
    return { startersBySlot, slotOf, benchIds, starterCount }
  }, [teamSelections, maxStarting, isSevens, playerById])

  const selectedPlayerIds = useMemo(() => new Set(teamSelections.keys()), [teamSelections])
  const unselected = availablePlayers.filter((p) => !selectedPlayerIds.has(p.user_id))

  const playerCategory = (p?: Player): Category => slugCategory(p?.players.position)
  const trayPlayers = unselected.filter((p) => isSevens || playerCategory(p) === category)

  // ---- Mutations (all go through commit for undo) ---------------------------
  const commit = (next: Map<string, TeamSelection>) => {
    undoStack.current.push(new Map(teamSelections))
    setUndoDepth(undoStack.current.length)
    onSelectionChange(next)
  }

  const baseSelection = (pid: string): TeamSelection => {
    const existing = teamSelections.get(pid)
    const natural = playerById.get(pid)?.players.position
    return existing
      ? { ...existing }
      : { player_id: pid, position: natural, is_starting: false, is_substitute: false }
  }

  const placeInSlot = (pid: string, slot: number, map?: Map<string, TeamSelection>) => {
    const next = map ?? new Map(teamSelections)
    // If someone else holds this slot, bump them to bench (callers that want a
    // swap handle it before calling). Here we assume the slot is free.
    const sel = baseSelection(pid)
    sel.is_starting = true
    sel.is_substitute = false
    sel.jersey_number = slot
    sel.position = playerById.get(pid)?.players.position || sel.position
    next.set(pid, sel)
    return next
  }

  const moveToBench = (pid: string) => {
    if (teamSelections.get(pid)?.is_substitute) return
    if (layout.benchIds.length >= bench) { showToast(`Bench is full (${bench}/${bench}).`); return }
    const next = new Map(teamSelections)
    const sel = baseSelection(pid)
    sel.is_starting = false
    sel.is_substitute = true
    sel.jersey_number = undefined
    next.set(pid, sel)
    commit(next)
  }

  const removeFromSquad = (pid: string) => {
    if (!teamSelections.has(pid)) return
    const next = new Map(teamSelections)
    next.delete(pid)
    commit(next)
  }

  const fitFor = useCallback((pid: string, slot: number): 'natural' | 'unit' | 'out' => {
    const pos = playerById.get(pid)?.players.position
    const natural = SLUG_TO_SLOTS[pos || ''] || []
    if (natural.includes(slot)) return 'natural'
    const slotCat: Category = isSevens
      ? (SEVENS_FORWARD_SLOTS.includes(slot) ? 'forwards' : 'backs')
      : (slot <= 8 ? 'forwards' : 'backs')
    return slugCategory(pos) === slotCat ? 'unit' : 'out'
  }, [playerById, isSevens])

  const slotLabel = (slot: number) => {
    const map: SlotMap = isSevens ? SEVENS_SLOTS : { ...FORWARDS_SLOTS, ...BACKS_SLOTS }
    return map[slot]?.label || `#${slot}`
  }

  // Place a player into a slot, handling occupancy (→ comparison panel) and
  // out-of-position warnings. `fromBump` carries the slot vacated by the mover.
  const tryPlace = (pid: string, slot: number) => {
    const occupant = layout.startersBySlot[slot]
    if (occupant && occupant !== pid) {
      // Propose a swap — open the analysis panel.
      setPending({ incomingId: pid, outgoingId: occupant, slot })
      return
    }
    if (occupant === pid) return // already there

    const fit = fitFor(pid, slot)
    const moverOldSlot = layout.slotOf.get(pid) // if moving pitch→pitch to an empty slot
    let next = new Map(teamSelections)
    next = placeInSlot(pid, slot, next)
    // Enforce starter cap: if we exceeded, push the lowest-rated extra to bench.
    const starters = Array.from(next.values()).filter((s) => s.is_starting && !s.is_substitute)
    if (starters.length > maxStarting) {
      // Shouldn't normally happen (slots are capped), but guard anyway.
      showToast(`Only ${maxStarting} can start.`)
      return
    }
    commit(next)
    if (fit === 'out') showToast(`Out of position: ${playerById.get(pid)?.name?.split(' ')[0] || 'Player'} is covering ${slotLabel(slot)} (different unit).`)
    else if (fit === 'unit') showToast(`Note: covering ${slotLabel(slot)} — not their usual slot.`)
    void moverOldSlot
  }

  const confirmSwap = () => {
    if (!pending) return
    const { incomingId, outgoingId, slot } = pending
    const next = new Map(teamSelections)
    const incomingOldSlot = layout.slotOf.get(incomingId)
    const incomingWasSub = teamSelections.get(incomingId)?.is_substitute
    // Incoming takes the slot.
    placeInSlot(incomingId, slot, next)
    // Outgoing goes to where incoming came from: another slot (pitch↔pitch swap)
    // or the bench (tray/bench → pitch).
    if (incomingOldSlot != null && !incomingWasSub) {
      placeInSlot(outgoingId, incomingOldSlot, next)
    } else {
      const outSel = { ...(next.get(outgoingId) as TeamSelection) }
      outSel.is_starting = false
      outSel.is_substitute = true
      outSel.jersey_number = undefined
      next.set(outgoingId, outSel)
      // bench capacity check
      const benchCount = Array.from(next.values()).filter((s) => s.is_substitute).length
      if (benchCount > bench) {
        showToast(`Bench is full — ${playerById.get(outgoingId)?.name?.split(' ')[0] || 'player'} removed from squad.`)
        // keep them in squad on bench anyway is over cap; instead drop from squad
        next.delete(outgoingId)
      }
    }
    commit(next)
    setPending(null)
    setSelectedId(null)
  }

  // ---- Tap-to-place ---------------------------------------------------------
  const handleCardTap = (pid: string) => {
    setSelectedId((cur) => (cur === pid ? null : pid))
  }
  const handleZoneTap = (zone: Zone) => {
    if (!selectedId) return
    const pid = selectedId
    if (zone === 'tray') { removeFromSquad(pid); setSelectedId(null); return }
    if (zone === 'bench') { moveToBench(pid); setSelectedId(null); return }
    const slot = Number(zone.slice(5))
    tryPlace(pid, slot)
    if (!layout.startersBySlot[slot] || layout.startersBySlot[slot] === pid) setSelectedId(null)
  }

  // ---- Drag -----------------------------------------------------------------
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id))
    setSelectedId(null)
  }
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null)
    const over = e.over
    if (!over) return
    const pid = String(e.active.id)
    const zone = String(over.id) as Zone
    if (zone === 'tray') return removeFromSquad(pid)
    if (zone === 'bench') return moveToBench(pid)
    if (zone.startsWith('slot-')) return tryPlace(pid, Number(zone.slice(5)))
  }

  // ---- Undo / reset ---------------------------------------------------------
  const undo = () => {
    const prev = undoStack.current.pop()
    setUndoDepth(undoStack.current.length)
    if (prev) onSelectionChange(prev)
  }
  const reset = () => {
    if (!initialRef.current) return
    undoStack.current.push(new Map(teamSelections))
    setUndoDepth(undoStack.current.length)
    onSelectionChange(new Map(initialRef.current))
  }

  // Slot numbers to show for current view.
  const slotNumbers = isSevens ? [1, 2, 3, 4, 5, 6, 7] : (category === 'forwards' ? FORWARD_SLOT_NUMBERS : BACK_SLOT_NUMBERS)
  const slotCoords: SlotMap = isSevens ? SEVENS_SLOTS : (category === 'forwards' ? FORWARDS_SLOTS : BACKS_SLOTS)

  const activePlayer = activeId ? playerById.get(activeId) : null
  const draggedFit = (slot: number) => (activeId ? fitFor(activeId, slot) : null)

  const starterCount = layout.starterCount
  const benchCount = layout.benchIds.length

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        const within = pointerWithin(args)
        return within.length ? within : rectIntersection(args)
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <div className="space-y-4">
        {/* Stats + controls bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-tm-border bg-tm-surface p-3 sm:p-4">
          <div className="flex items-center gap-5">
            <div className="flex flex-col">
              <span className="text-[11px] uppercase tracking-wide text-tm-text-3">Starters</span>
              <span className={`text-lg font-bold ${starterCount === maxStarting ? 'text-success' : 'text-tm-text-1'}`}>
                {starterCount}<span className="text-sm font-medium text-tm-text-3">/{maxStarting}</span>
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] uppercase tracking-wide text-tm-text-3">Bench</span>
              <span className={`text-lg font-bold ${benchCount >= bench ? 'text-warning' : 'text-tm-text-1'}`}>
                {benchCount}<span className="text-sm font-medium text-tm-text-3">/{bench}</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={undo} disabled={undoDepth === 0}
              className="flex items-center gap-1.5 rounded-lg bg-tm-surface-hover px-3 py-2 text-sm text-tm-text-1 disabled:opacity-40">
              <Undo2 className="h-4 w-4" /> Undo
            </button>
            <button onClick={reset}
              className="flex items-center gap-1.5 rounded-lg bg-tm-surface-hover px-3 py-2 text-sm text-tm-text-1">
              <RotateCcw className="h-4 w-4" /> Reset
            </button>
            {onSave && (
              <button onClick={onSave}
                className="flex items-center gap-1.5 rounded-lg bg-tm-primary px-4 py-2 text-sm font-semibold text-tm-on-primary hover:opacity-90">
                <Save className="h-4 w-4" /> Save Squad
              </button>
            )}
          </div>
        </div>

        {selectedId && (
          <div className="flex items-center gap-2 rounded-lg border border-tm-primary/40 bg-tm-primary/10 px-3 py-2 text-sm text-tm-text-1">
            <Info className="h-4 w-4 text-tm-primary" />
            <span><b>{playerById.get(selectedId)?.name}</b> selected — tap a pitch position, the bench, or the tray to place. Tap again to deselect.</span>
          </div>
        )}

        {/* Category toggle (fifteens only) */}
        {!isSevens && (
          <div className="flex items-center justify-between">
            <span className="rounded bg-teal-500 px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">{category}</span>
            <button
              onClick={() => setCategory((c) => (c === 'forwards' ? 'backs' : 'forwards'))}
              className="rounded-full border border-tm-border bg-tm-surface-hover px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-tm-text-1 hover:bg-tm-surface"
            >
              Show {category === 'forwards' ? 'Backs' : 'Forwards'}
            </button>
          </div>
        )}

        {/* Interactive pitch */}
        <PitchBackdrop pitchBackgroundImage={pitchBackgroundImage}>
          {slotNumbers.map((n) => {
            const coord = slotCoords[n]
            if (!coord) return null
            const occupantId = layout.startersBySlot[n]
            const occupant = occupantId ? playerById.get(occupantId) : null
            return (
              <SlotDroppable
                key={n}
                slot={n}
                x={coord.x}
                y={coord.y}
                highlight={activeId ? draggedFit(n) : null}
                onTap={() => handleZoneTap(`slot-${n}`)}
              >
                {occupant ? (
                  <DraggableCard
                    pid={occupantId}
                    player={occupant}
                    number={occupant.players.jersey_number || n}
                    code={coord.code}
                    rating={ratings[occupantId]?.overall_rating ?? null}
                    lowConfidence={ratings[occupantId]?.confidence === 'low'}
                    flag={flagFor(occupantId)}
                    selected={selectedId === occupantId}
                    onTap={() => {
                      // If another player is already picked, tapping this slot's
                      // occupant proposes a swap; otherwise just select them.
                      if (selectedId && selectedId !== occupantId) tryPlace(selectedId, n)
                      else handleCardTap(occupantId)
                    }}
                  />
                ) : (
                  <EmptySlot number={n} code={coord.code} />
                )}
              </SlotDroppable>
            )
          })}
        </PitchBackdrop>

        {/* Bench drop zone */}
        <BenchZone count={benchCount} limit={bench} onTap={() => handleZoneTap('bench')}>
          {layout.benchIds.length === 0 ? (
            <p className="w-full py-4 text-center text-sm text-tm-text-3">Drag players here for the bench.</p>
          ) : (
            layout.benchIds.map((pid) => {
              const p = playerById.get(pid)
              if (!p) return null
              return (
                <DraggableCard
                  key={pid}
                  pid={pid}
                  player={p}
                  size="bench"
                  number={p.players.jersey_number || '–'}
                  code={codeForSlug(p.players.position)}
                  rating={ratings[pid]?.overall_rating ?? null}
                  lowConfidence={ratings[pid]?.confidence === 'low'}
                  flag={flagFor(pid)}
                  selected={selectedId === pid}
                  onTap={() => handleCardTap(pid)}
                />
              )
            })
          )}
        </BenchZone>

        {/* Player tray */}
        <TrayZone
          category={isSevens ? null : category}
          count={trayPlayers.length}
          onTap={() => handleZoneTap('tray')}
        >
          {trayPlayers.length === 0 ? (
            <p className="w-full py-4 text-center text-sm text-tm-text-3">
              No unselected {isSevens ? 'players' : category} — everyone is placed.
            </p>
          ) : (
            trayPlayers.map((p) => (
              <DraggableCard
                key={p.user_id}
                pid={p.user_id}
                player={p}
                size="bench"
                number={p.players.jersey_number || '–'}
                code={codeForSlug(p.players.position)}
                rating={ratings[p.user_id]?.overall_rating ?? null}
                lowConfidence={ratings[p.user_id]?.confidence === 'low'}
                flag={flagFor(p.user_id)}
                selected={selectedId === p.user_id}
                onTap={() => handleCardTap(p.user_id)}
              />
            ))
          )}
        </TrayZone>
      </div>

      {/* Drag preview */}
      <DragOverlay dropAnimation={null}>
        {activePlayer ? (
          <div className="pointer-events-none">
            <PlayerCard
              sel={{ player_id: activePlayer.user_id, player: { name: activePlayer.name }, profile_picture_url: activePlayer.profile_picture_url, position: activePlayer.players.position }}
              number={activePlayer.players.jersey_number || '–'}
              code={codeForSlug(activePlayer.players.position)}
              size="bench"
              rating={ratings[activePlayer.user_id]?.overall_rating ?? null}
              lowConfidence={ratings[activePlayer.user_id]?.confidence === 'low'}
              flag={flagFor(activePlayer.user_id)}
            />
          </div>
        ) : null}
      </DragOverlay>

      {/* Substitution analysis panel (bottom sheet on mobile) */}
      {pending && (
        <SubstitutionPanel
          incoming={{ player: playerById.get(pending.incomingId)!, rating: ratings[pending.incomingId] }}
          outgoing={{ player: playerById.get(pending.outgoingId)!, rating: ratings[pending.outgoingId] }}
          slotLabel={slotLabel(pending.slot)}
          unit={(isSevens ? SEVENS_FORWARD_SLOTS.includes(pending.slot) : pending.slot <= 8) ? 'forwards' : 'backs'}
          fit={fitFor(pending.incomingId, pending.slot)}
          incomingFlag={flagFor(pending.incomingId)}
          teamSelections={teamSelections}
          ratings={ratings}
          onConfirm={confirmSwap}
          onCancel={() => setPending(null)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4">
          <div className="flex items-center gap-2 rounded-lg bg-tm-text-1 px-4 py-2.5 text-sm font-medium text-tm-bg shadow-lg">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" />
            {toast}
          </div>
        </div>
      )}
    </DndContext>
  )
}

// ---- Draggable card wrapper -------------------------------------------------
function DraggableCard({ pid, player, number, code, size = 'pitch', rating, lowConfidence, flag, selected, onTap }: {
  pid: string
  player: Player
  number: number | string
  code: string
  size?: 'pitch' | 'bench'
  rating?: number | null
  lowConfidence?: boolean
  flag?: 'injured' | 'unavailable' | null
  selected?: boolean
  onTap?: () => void
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: pid })
  const sel: Selection = {
    player_id: pid,
    player: { name: player.name },
    profile_picture_url: player.profile_picture_url,
    position: player.players.position,
  }
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => { e.stopPropagation(); onTap?.() }}
      className={`touch-none rounded-lg transition-opacity ${isDragging ? 'opacity-30' : ''} ${selected ? 'ring-2 ring-tm-primary ring-offset-1 ring-offset-tm-surface' : ''}`}
    >
      <PlayerCard sel={sel} number={number} code={code} size={size} rating={rating} lowConfidence={lowConfidence} flag={flag} />
    </div>
  )
}

// ---- Slot droppable ---------------------------------------------------------
function SlotDroppable({ slot, x, y, highlight, onTap, children }: {
  slot: number
  x: number
  y: number
  highlight: 'natural' | 'unit' | 'out' | null
  onTap: () => void
  children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `slot-${slot}` })
  const ring =
    isOver ? 'ring-4 ring-tm-primary' :
    highlight === 'natural' ? 'ring-2 ring-emerald-400/90' :
    highlight === 'unit' ? 'ring-2 ring-amber-300/80' :
    highlight === 'out' ? 'ring-2 ring-red-400/70' : ''
  return (
    <div
      ref={setNodeRef}
      onClick={onTap}
      className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-lg ${ring}`}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      {children}
    </div>
  )
}

// ---- Bench zone -------------------------------------------------------------
function BenchZone({ count, limit, onTap, children }: {
  count: number; limit: number; onTap: () => void; children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'bench' })
  return (
    <div className="overflow-hidden rounded-lg border border-tm-border bg-tm-surface">
      <div className="flex items-center justify-between border-b border-tm-border px-4 py-2.5">
        <span className="text-sm font-semibold text-tm-text-1">Bench</span>
        <span className={`text-sm font-bold ${count >= limit ? 'text-warning' : 'text-tm-text-3'}`}>{count}/{limit}</span>
      </div>
      <div
        ref={setNodeRef}
        onClick={onTap}
        className={`flex min-h-[96px] flex-wrap gap-3 p-4 transition-colors ${isOver ? 'bg-tm-primary/10 ring-2 ring-inset ring-tm-primary' : ''}`}
      >
        {children}
      </div>
    </div>
  )
}

// ---- Tray zone --------------------------------------------------------------
function TrayZone({ category, count, onTap, children }: {
  category: Category | null; count: number; onTap: () => void; children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id: 'tray' })
  return (
    <div className="overflow-hidden rounded-lg border border-tm-border bg-tm-surface">
      <div className="flex items-center justify-between border-b border-tm-border px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-tm-text-3" />
          <span className="text-sm font-semibold text-tm-text-1">
            Available {category ? (category === 'forwards' ? 'Forwards' : 'Backs') : 'Players'}
          </span>
          <span className="text-xs text-tm-text-3">({count})</span>
        </div>
        <span className="text-[11px] text-tm-text-3">Drag onto the pitch or bench</span>
      </div>
      <div
        ref={setNodeRef}
        onClick={onTap}
        className={`flex min-h-[96px] flex-wrap gap-3 p-4 transition-colors ${isOver ? 'bg-tm-surface-hover ring-2 ring-inset ring-tm-border' : ''}`}
      >
        {children}
      </div>
    </div>
  )
}
