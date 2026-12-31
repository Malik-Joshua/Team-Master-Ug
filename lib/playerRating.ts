/**
 * Player Rating Logic
 * 
 * Calculates a 0-100 rating for players based on match statistics,
 * normalized per 80 minutes, compared within position groups.
 * 
 * Metrics:
 * - Tackle rate: tackles_made / (tackles_made + tackles_missed)
 * - Carries per 80: carries / minutes_played * 80
 * - Tries per 80: tries_scored / minutes_played * 80
 * - Error rate: ball_handling_errors / minutes_played * 80 (lower is better)
 * - Fitness: attendance rate from recent training (last 4 weeks)
 * - Attendance: overall training attendance rate
 * - Caps: number of matches played
 */

export interface PlayerStats {
  player_id: string
  position: string
  category: 'forwards' | 'backs'
  tackles_made: number
  tackles_missed: number
  ball_handling_errors: number
  carries: number
  tries_scored: number
  minutes_played: number
  attendance_rate: number | null // 0-100
  recent_fitness: number | null // 0-100, from last 4 weeks
  caps: number
}

export interface RatingWeights {
  tackle_rate_weight: number
  carries_weight: number
  tries_weight: number
  error_rate_weight: number
  fitness_weight: number
  attendance_weight: number
  caps_weight: number
}

export interface PlayerRating {
  player_id: string
  overall_rating: number
  confidence: 'high' | 'low'
  breakdown: {
    tackle_rate: number
    carries: number
    tries: number
    error_rate: number
    fitness: number
    attendance: number
    caps: number
  }
  normalized_stats: {
    tackles_per_80: number
    carries_per_80: number
    tries_per_80: number
    errors_per_80: number
  }
}

const MIN_MINUTES_FOR_CONFIDENCE = 160 // 2 full matches
const MIN_ATTENDANCE_SESSIONS = 4

/**
 * Normalize a value to 0-100 scale based on the min/max in the position group
 */
function normalizeTo100(value: number, min: number, max: number): number {
  if (max === min) {
    // If all values are the same, give a mid-range score based on absolute value
    // For tackle rate, use the actual value (0-100)
    // For other stats, assume average performance
    return 50
  }
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))
}

/**
 * Calculate tackle rate (0-100)
 * Higher is better
 */
function calculateTackleRate(tacklesMade: number, tacklesMissed: number): number {
  const total = tacklesMade + tacklesMissed
  if (total === 0) return 50 // No data
  return (tacklesMade / total) * 100
}

/**
 * Normalize stats per 80 minutes
 */
function normalizePer80(value: number, minutes: number): number {
  if (minutes === 0) return 0
  return (value / minutes) * 80
}

/**
 * Calculate player rating
 */
export function calculatePlayerRating(
  stats: PlayerStats,
  allStatsInCategory: PlayerStats[],
  weights: RatingWeights
): PlayerRating {
  // Normalize all stats per 80 minutes
  const tacklesPer80 = normalizePer80(stats.tackles_made, stats.minutes_played)
  const carriesPer80 = normalizePer80(stats.carries, stats.minutes_played)
  const triesPer80 = normalizePer80(stats.tries_scored, stats.minutes_played)
  const errorsPer80 = normalizePer80(stats.ball_handling_errors, stats.minutes_played)

  // Calculate tackle rate
  const tackleRate = calculateTackleRate(stats.tackles_made, stats.tackles_missed)

  // Get min/max values for normalization within position group
  const tacklesPer80Values = allStatsInCategory.map(s => normalizePer80(s.tackles_made, s.minutes_played))
  const carriesPer80Values = allStatsInCategory.map(s => normalizePer80(s.carries, s.minutes_played))
  const triesPer80Values = allStatsInCategory.map(s => normalizePer80(s.tries_scored, s.minutes_played))
  const errorsPer80Values = allStatsInCategory.map(s => normalizePer80(s.ball_handling_errors, s.minutes_played))
  const tackleRateValues = allStatsInCategory.map(s => calculateTackleRate(s.tackles_made, s.tackles_missed))
  const attendanceValues = allStatsInCategory.map(s => s.attendance_rate ?? 0)
  const fitnessValues = allStatsInCategory.map(s => s.recent_fitness ?? 0)
  const capsValues = allStatsInCategory.map(s => s.caps)

  // Helper to get min/max with fallbacks for edge cases
  const getMinMax = (values: number[], defaultValue: number = 0) => {
    const filtered = values.filter(v => v > 0)
    if (filtered.length === 0) return { min: 0, max: defaultValue }
    return { min: Math.min(...filtered), max: Math.max(...values) }
  }

  const { min: minTackles, max: maxTackles } = getMinMax(tacklesPer80Values, 20)
  const { min: minCarries, max: maxCarries } = getMinMax(carriesPer80Values, 15)
  const { min: minTries, max: maxTries } = getMinMax(triesPer80Values, 3)
  const { min: minErrors, max: maxErrors } = getMinMax(errorsPer80Values, 5)
  
  // For tackle rate, use the actual value directly since it's already 0-100
  const normalizedTackleRate = tackleRate
  
  const { min: minAttendance, max: maxAttendance } = getMinMax(attendanceValues, 100)
  const { min: minFitness, max: maxFitness } = getMinMax(fitnessValues, 100)
  const { min: minCaps, max: maxCaps } = getMinMax(capsValues, 30)

  // Normalize each metric to 0-100
  const normalizedCarries = normalizeTo100(carriesPer80, minCarries, maxCarries)
  const normalizedTries = normalizeTo100(triesPer80, minTries, maxTries)
  const normalizedErrors = normalizeTo100(errorsPer80, minErrors, maxErrors)
  const normalizedAttendance = stats.attendance_rate !== null 
    ? normalizeTo100(stats.attendance_rate, minAttendance, maxAttendance)
    : 0
  const normalizedFitness = stats.recent_fitness !== null
    ? normalizeTo100(stats.recent_fitness, minFitness, maxFitness)
    : 0
  const normalizedCaps = normalizeTo100(stats.caps, minCaps, maxCaps)

  // For error rate, lower is better, so invert the score
  const errorScore = 100 - normalizedErrors

  // Determine which metrics have data
  const hasTackleData = stats.tackles_made > 0 || stats.tackles_missed > 0
  const hasCarriesData = stats.carries > 0
  const hasTriesData = stats.tries_scored > 0
  const hasErrorData = stats.ball_handling_errors > 0
  const hasAttendanceData = stats.attendance_rate !== null
  const hasFitnessData = stats.recent_fitness !== null
  const hasCapsData = stats.caps > 0

  // Calculate total weight of available metrics
  let totalWeight = 0
  if (hasTackleData) totalWeight += weights.tackle_rate_weight
  if (hasCarriesData) totalWeight += weights.carries_weight
  if (hasTriesData) totalWeight += weights.tries_weight
  if (hasErrorData) totalWeight += weights.error_rate_weight
  if (hasFitnessData) totalWeight += weights.fitness_weight
  if (hasAttendanceData) totalWeight += weights.attendance_weight
  if (hasCapsData) totalWeight += weights.caps_weight

  // Re-weight if some metrics are missing
  const reweightFactor = totalWeight > 0 ? 100 / totalWeight : 0

  // Calculate weighted score
  // Each weight is a percentage, so we divide by 100
  // The reweightFactor scales the weights to sum to 100% for available metrics
  let weightedScore = 0
  if (hasTackleData) {
    weightedScore += normalizedTackleRate * (weights.tackle_rate_weight * reweightFactor / 100)
  }
  if (hasCarriesData) {
    weightedScore += normalizedCarries * (weights.carries_weight * reweightFactor / 100)
  }
  if (hasTriesData) {
    weightedScore += normalizedTries * (weights.tries_weight * reweightFactor / 100)
  }
  if (hasErrorData) {
    weightedScore += errorScore * (weights.error_rate_weight * reweightFactor / 100)
  }
  if (hasFitnessData) {
    weightedScore += normalizedFitness * (weights.fitness_weight * reweightFactor / 100)
  }
  if (hasAttendanceData) {
    weightedScore += normalizedAttendance * (weights.attendance_weight * reweightFactor / 100)
  }
  if (hasCapsData) {
    weightedScore += normalizedCaps * (weights.caps_weight * reweightFactor / 100)
  }

  // Ensure the score is within 0-100 range
  weightedScore = Math.max(0, Math.min(100, weightedScore))

  // Determine confidence level
  const hasEnoughMinutes = stats.minutes_played >= MIN_MINUTES_FOR_CONFIDENCE
  const hasEnoughAttendance = stats.attendance_rate !== null && stats.attendance_rate > 0
  const confidence: 'high' | 'low' = (hasEnoughMinutes && hasEnoughAttendance) ? 'high' : 'low'

  return {
    player_id: stats.player_id,
    overall_rating: Math.round(weightedScore),
    confidence,
    breakdown: {
      tackle_rate: Math.round(normalizedTackleRate),
      carries: Math.round(normalizedCarries),
      tries: Math.round(normalizedTries),
      error_rate: Math.round(errorScore),
      fitness: Math.round(normalizedFitness),
      attendance: Math.round(normalizedAttendance),
      caps: Math.round(normalizedCaps),
    },
    normalized_stats: {
      tackles_per_80: Math.round(tacklesPer80 * 10) / 10,
      carries_per_80: Math.round(carriesPer80 * 10) / 10,
      tries_per_80: Math.round(triesPer80 * 10) / 10,
      errors_per_80: Math.round(errorsPer80 * 10) / 10,
    },
  }
}

/**
 * Calculate ratings for multiple players
 */
export function calculateRatings(
  stats: PlayerStats[],
  weightsByCategory: Record<'forwards' | 'backs', RatingWeights>
): Map<string, PlayerRating> {
  const ratings = new Map<string, PlayerRating>()

  const forwards = stats.filter(s => s.category === 'forwards')
  const backs = stats.filter(s => s.category === 'backs')

  forwards.forEach(playerStats => {
    const rating = calculatePlayerRating(playerStats, forwards, weightsByCategory.forwards)
    ratings.set(playerStats.player_id, rating)
  })

  backs.forEach(playerStats => {
    const rating = calculatePlayerRating(playerStats, backs, weightsByCategory.backs)
    ratings.set(playerStats.player_id, rating)
  })

  return ratings
}

/**
 * Form (season) weights: the current-season rating excludes caps entirely —
 * caps is a career/longevity stat, so a veteran shouldn't auto-rank high on
 * current form. The engine renormalises the remaining weights to 100%
 * automatically (a zero weight is simply never added to the total), so these
 * are the default weights with caps zeroed.
 */
export function getFormWeights(): Record<'forwards' | 'backs', RatingWeights> {
  const base = getDefaultWeights()
  return {
    forwards: { ...base.forwards, caps_weight: 0 },
    backs: { ...base.backs, caps_weight: 0 },
  }
}

/**
 * Shrink a season rating toward an anchor (the player's career rating, or a
 * neutral 50 when there's little career to go on) based on how many minutes
 * the player has actually played this season. Early in a season a player has
 * almost no data, so the rating sits near the anchor and is stable; as season
 * minutes accrue, the season performance takes over. K is the "half-weight"
 * point in minutes (~2 full matches).
 */
export function shrinkRating(
  seasonRating: number,
  anchor: number,
  seasonMinutes: number,
  k = 160,
): number {
  const w = seasonMinutes / (seasonMinutes + k)
  return Math.round(seasonRating * w + anchor * (1 - w))
}

/**
 * Get default rating weights
 */
export function getDefaultWeights(): Record<'forwards' | 'backs', RatingWeights> {
  return {
    forwards: {
      tackle_rate_weight: 25,
      carries_weight: 20,
      tries_weight: 5,
      error_rate_weight: 15,
      fitness_weight: 20,
      attendance_weight: 10,
      caps_weight: 5,
    },
    backs: {
      tackle_rate_weight: 15,
      carries_weight: 15,
      tries_weight: 20,
      error_rate_weight: 20,
      fitness_weight: 15,
      attendance_weight: 10,
      caps_weight: 5,
    },
  }
}
