// Role limits configuration for the club. Kept generous so an admin can add
// staff freely (multiple admins, coaches, etc. are supported — the Staff
// Directory numbers same-role members "Admin #2" to tell them apart).
export const ROLE_LIMITS = {
  admin: 10,
  finance_admin: 5,
  data_admin: 5,
  player: 100,
  coach: 10,
  // Assistant Coach: shares the Head Coach's dashboard and permissions
  // (team selection, match-day attendance, stats entry). Whenever either
  // one records a team selection or match-day attendance, the other coach
  // role gets notified — see notifyOtherCoaches() in lib/notify-coaches.ts —
  // so the two don't make conflicting entries for the same fixture.
  asst_coach: 10,
  // Strength & Conditioning coach: shares the Coach dashboard/permissions and
  // is squad-assignable, but owns the Fitness feature (recording fitness tests).
  sc_coach: 10,
  physio: 10,
  club_captain: 5,
  // Secretariat: the club's administrative coordination department.
  secretariat: 5,
} as const

export type Role = keyof typeof ROLE_LIMITS

/**
 * Get the maximum allowed users for a specific role
 */
export function getRoleLimit(role: Role): number {
  return ROLE_LIMITS[role]
}

/**
 * Check if a role can accept more users
 * @param currentCount - Current number of users with this role
 * @param role - The role to check
 * @returns Object with canAdd (boolean) and remaining (number)
 */
export function checkRoleLimit(currentCount: number, role: Role): {
  canAdd: boolean
  remaining: number
  limit: number
} {
  const limit = getRoleLimit(role)
  const remaining = Math.max(0, limit - currentCount)
  const canAdd = remaining > 0

  return {
    canAdd,
    remaining,
    limit,
  }
}

/**
 * Get a user-friendly error message for role limit exceeded
 */
export function getRoleLimitErrorMessage(role: Role, currentCount: number): string {
  const limit = getRoleLimit(role)
  const roleName = role === 'data_admin' ? 'Team Manager' : role === 'finance_admin' ? 'Finance Admin' : role === 'club_captain' ? 'Club Captain' : role === 'asst_coach' ? 'Assistant Coach' : role === 'sc_coach' ? 'S&C Coach' : role === 'secretariat' ? 'Secretariat' : role.charAt(0).toUpperCase() + role.slice(1)
  
  return `Cannot add more ${roleName}s. The limit is ${limit} and you currently have ${currentCount}. Please remove an existing ${roleName} or contact the system administrator.`
}
