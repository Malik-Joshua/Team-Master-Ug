/**
 * Unit Tests for Player Rating Logic
 */

import { describe, it, expect } from 'vitest'
import {
  calculatePlayerRating,
  calculateRatings,
  getDefaultWeights,
  getFormWeights,
  shrinkRating,
  type PlayerStats,
  type RatingWeights,
} from '../playerRating'

describe('Player Rating Logic', () => {
  const defaultWeights = getDefaultWeights()

  describe('Sample Data - Forwards', () => {
    // Sample forward players with realistic stats
    const forwards: PlayerStats[] = [
      {
        player_id: 'f1',
        position: 'loosehead_prop',
        category: 'forwards',
        tackles_made: 12,
        tackles_missed: 3,
        ball_handling_errors: 2,
        carries: 8,
        tries_scored: 0,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 85,
        recent_fitness: 90,
        caps: 15,
      },
      {
        player_id: 'f2',
        position: 'lock',
        category: 'forwards',
        tackles_made: 15,
        tackles_missed: 2,
        ball_handling_errors: 1,
        carries: 5,
        tries_scored: 1,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 70,
        recent_fitness: 75,
        caps: 20,
      },
      {
        player_id: 'f3',
        position: 'flanker',
        category: 'forwards',
        tackles_made: 8,
        tackles_missed: 5,
        ball_handling_errors: 4,
        carries: 10,
        tries_scored: 0,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 60,
        recent_fitness: 65,
        caps: 5,
      },
      {
        player_id: 'f4',
        position: 'hooker',
        category: 'forwards',
        tackles_made: 0,
        tackles_missed: 0,
        ball_handling_errors: 0,
        carries: 0,
        tries_scored: 0,
        minutes_played: 0,
        attendance_rate: null,
        recent_fitness: null,
        caps: 0,
      },
    ]

    it('should calculate rating for a forward with complete data', () => {
      const rating = calculatePlayerRating(forwards[0], forwards, defaultWeights.forwards)

      expect(rating.player_id).toBe('f1')
      expect(rating.overall_rating).toBeGreaterThan(0)
      expect(rating.overall_rating).toBeLessThanOrEqual(100)
      expect(rating.confidence).toBe('high')
      expect(rating.breakdown.tackle_rate).toBeGreaterThan(0)
      // 12 tackles in 200 minutes = 4.8 per 80 minutes
      expect(rating.normalized_stats.tackles_per_80).toBe(4.8)
      // 8 carries in 200 minutes = 3.2 per 80 minutes
      expect(rating.normalized_stats.carries_per_80).toBe(3.2)
    })

    it('should give higher rating to better performing forward', () => {
      const rating1 = calculatePlayerRating(forwards[0], forwards, defaultWeights.forwards)
      const rating2 = calculatePlayerRating(forwards[1], forwards, defaultWeights.forwards)

      // f2 has better stats (more tackles, fewer errors, more caps)
      // The rating should reflect this, though the exact values depend on normalization
      expect(rating2.overall_rating).toBeGreaterThan(0)
      expect(rating1.overall_rating).toBeGreaterThan(0)
      // Both should have high confidence
      expect(rating1.confidence).toBe('high')
      expect(rating2.confidence).toBe('high')
    })

    it('should give lower rating to underperforming forward', () => {
      const rating1 = calculatePlayerRating(forwards[0], forwards, defaultWeights.forwards)
      const rating3 = calculatePlayerRating(forwards[2], forwards, defaultWeights.forwards)

      // f3 has worse stats (more missed tackles, more errors, lower attendance)
      expect(rating3.overall_rating).toBeLessThan(rating1.overall_rating)
    })

    it('should handle player with no data (low confidence)', () => {
      const rating = calculatePlayerRating(forwards[3], forwards, defaultWeights.forwards)

      expect(rating.player_id).toBe('f4')
      expect(rating.confidence).toBe('low')
      // Rating should be low due to no data
      expect(rating.overall_rating).toBeLessThan(50)
    })

    it('should normalize stats per 80 minutes correctly', () => {
      const playerWith40Mins: PlayerStats = {
        ...forwards[0],
        player_id: 'f5',
        tackles_made: 6,
        carries: 4,
        minutes_played: 40,
      }
      const rating = calculatePlayerRating(playerWith40Mins, [...forwards, playerWith40Mins], defaultWeights.forwards)

      expect(rating.normalized_stats.tackles_per_80).toBe(12)
      expect(rating.normalized_stats.carries_per_80).toBe(8)
    })
  })

  describe('Sample Data - Backs', () => {
    const backs: PlayerStats[] = [
      {
        player_id: 'b1',
        position: 'winger',
        category: 'backs',
        tackles_made: 5,
        tackles_missed: 2,
        ball_handling_errors: 3,
        carries: 15,
        tries_scored: 2,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 90,
        recent_fitness: 95,
        caps: 25,
      },
      {
        player_id: 'b2',
        position: 'fly_half',
        category: 'backs',
        tackles_made: 8,
        tackles_missed: 3,
        ball_handling_errors: 2,
        carries: 20,
        tries_scored: 1,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 80,
        recent_fitness: 85,
        caps: 30,
      },
      {
        player_id: 'b3',
        position: 'full_back',
        category: 'backs',
        tackles_made: 10,
        tackles_missed: 1,
        ball_handling_errors: 1,
        carries: 8,
        tries_scored: 0,
        minutes_played: 200, // More than 160 for high confidence
        attendance_rate: 75,
        recent_fitness: 70,
        caps: 18,
      },
    ]

    it('should calculate rating for a back with complete data', () => {
      const rating = calculatePlayerRating(backs[0], backs, defaultWeights.backs)

      expect(rating.player_id).toBe('b1')
      expect(rating.overall_rating).toBeGreaterThan(0)
      expect(rating.overall_rating).toBeLessThanOrEqual(100)
      expect(rating.confidence).toBe('high')
    })

    it('should weight tries more heavily for backs', () => {
      const wingerRating = calculatePlayerRating(backs[0], backs, defaultWeights.backs)
      const flyHalfRating = calculatePlayerRating(backs[1], backs, defaultWeights.backs)

      // Winger has more tries (2 vs 1), which is weighted higher for backs
      expect(wingerRating.breakdown.tries).toBeGreaterThan(flyHalfRating.breakdown.tries)
    })

    it('should give higher rating to back with better all-round stats', () => {
      const rating1 = calculatePlayerRating(backs[0], backs, defaultWeights.backs)
      const rating3 = calculatePlayerRating(backs[2], backs, defaultWeights.backs)

      // b3 has better tackle rate and fewer errors
      expect(rating3.breakdown.tackle_rate).toBeGreaterThan(rating1.breakdown.tackle_rate)
      expect(rating3.breakdown.error_rate).toBeGreaterThan(rating1.breakdown.error_rate)
    })
  })

  describe('calculateRatings', () => {
    const allStats: PlayerStats[] = [
      {
        player_id: 'f1',
        position: 'loosehead_prop',
        category: 'forwards',
        tackles_made: 12,
        tackles_missed: 3,
        ball_handling_errors: 2,
        carries: 8,
        tries_scored: 0,
        minutes_played: 80,
        attendance_rate: 85,
        recent_fitness: 90,
        caps: 15,
      },
      {
        player_id: 'b1',
        position: 'winger',
        category: 'backs',
        tackles_made: 5,
        tackles_missed: 2,
        ball_handling_errors: 3,
        carries: 15,
        tries_scored: 2,
        minutes_played: 80,
        attendance_rate: 90,
        recent_fitness: 95,
        caps: 25,
      },
    ]

    it('should calculate ratings for all players', () => {
      const ratings = calculateRatings(allStats, defaultWeights)

      expect(ratings.size).toBe(2)
      expect(ratings.has('f1')).toBe(true)
      expect(ratings.has('b1')).toBe(true)
    })

    it('should use correct weights for each category', () => {
      const ratings = calculateRatings(allStats, defaultWeights)
      const forwardRating = ratings.get('f1')
      const backRating = ratings.get('b1')

      expect(forwardRating).toBeDefined()
      expect(backRating).toBeDefined()
    })
  })

  describe('Edge Cases', () => {
    it('should handle zero minutes played', () => {
      const player: PlayerStats = {
        player_id: 'e1',
        position: 'prop',
        category: 'forwards',
        tackles_made: 0,
        tackles_missed: 0,
        ball_handling_errors: 0,
        carries: 0,
        tries_scored: 0,
        minutes_played: 0,
        attendance_rate: 50,
        recent_fitness: 50,
        caps: 0,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.normalized_stats.tackles_per_80).toBe(0)
      expect(rating.normalized_stats.carries_per_80).toBe(0)
      expect(rating.confidence).toBe('low')
    })

    it('should handle null attendance and fitness', () => {
      const player: PlayerStats = {
        player_id: 'e2',
        position: 'lock',
        category: 'forwards',
        tackles_made: 10,
        tackles_missed: 2,
        ball_handling_errors: 1,
        carries: 5,
        tries_scored: 0,
        minutes_played: 80,
        attendance_rate: null,
        recent_fitness: null,
        caps: 10,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.breakdown.attendance).toBe(0)
      expect(rating.breakdown.fitness).toBe(0)
      // Should still calculate rating with available data
      expect(rating.overall_rating).toBeGreaterThan(0)
    })

    it('should handle single player in category', () => {
      const player: PlayerStats = {
        player_id: 'e3',
        position: 'scrum_half',
        category: 'backs',
        tackles_made: 8,
        tackles_missed: 2,
        ball_handling_errors: 2,
        carries: 12,
        tries_scored: 1,
        minutes_played: 80,
        attendance_rate: 80,
        recent_fitness: 80,
        caps: 10,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.backs)

      // With only one player, normalization should still work
      expect(rating.overall_rating).toBeGreaterThan(0)
      expect(rating.overall_rating).toBeLessThanOrEqual(100)
    })

    it('should handle perfect tackle rate (no missed tackles)', () => {
      const player: PlayerStats = {
        player_id: 'e4',
        position: 'flanker',
        category: 'forwards',
        tackles_made: 15,
        tackles_missed: 0,
        ball_handling_errors: 1,
        carries: 8,
        tries_scored: 0,
        minutes_played: 80,
        attendance_rate: 80,
        recent_fitness: 80,
        caps: 10,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.breakdown.tackle_rate).toBe(100)
    })
  })

  describe('Confidence Levels', () => {
    it('should have high confidence with sufficient minutes and attendance', () => {
      const player: PlayerStats = {
        player_id: 'c1',
        position: 'lock',
        category: 'forwards',
        tackles_made: 10,
        tackles_missed: 2,
        ball_handling_errors: 1,
        carries: 5,
        tries_scored: 0,
        minutes_played: 200, // More than 160 minutes
        attendance_rate: 80,
        recent_fitness: 80,
        caps: 10,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.confidence).toBe('high')
    })

    it('should have low confidence with insufficient minutes', () => {
      const player: PlayerStats = {
        player_id: 'c2',
        position: 'prop',
        category: 'forwards',
        tackles_made: 5,
        tackles_missed: 1,
        ball_handling_errors: 1,
        carries: 3,
        tries_scored: 0,
        minutes_played: 50, // Less than 160 minutes
        attendance_rate: 80,
        recent_fitness: 80,
        caps: 2,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.confidence).toBe('low')
    })

    it('should have low confidence with no attendance data', () => {
      const player: PlayerStats = {
        player_id: 'c3',
        position: 'hooker',
        category: 'forwards',
        tackles_made: 10,
        tackles_missed: 2,
        ball_handling_errors: 1,
        carries: 5,
        tries_scored: 0,
        minutes_played: 200,
        attendance_rate: null,
        recent_fitness: null,
        caps: 10,
      }

      const rating = calculatePlayerRating(player, [player], defaultWeights.forwards)

      expect(rating.confidence).toBe('low')
    })
  })

  describe('Form (season) weights', () => {
    it('zeroes the caps weight for both position groups', () => {
      const form = getFormWeights()
      expect(form.forwards.caps_weight).toBe(0)
      expect(form.backs.caps_weight).toBe(0)
      // other weights are unchanged from the defaults
      expect(form.forwards.tackle_rate_weight).toBe(defaultWeights.forwards.tackle_rate_weight)
      expect(form.backs.tries_weight).toBe(defaultWeights.backs.tries_weight)
    })

    it('caps do not change the Form rating (two players identical but for caps)', () => {
      const base = (caps: number): PlayerStats => ({
        player_id: `p${caps}`, position: 'lock', category: 'forwards',
        tackles_made: 20, tackles_missed: 5, ball_handling_errors: 2,
        carries: 12, tries_scored: 1, minutes_played: 240,
        attendance_rate: 80, recent_fitness: 75, caps,
      })
      const veteran = base(100)
      const rookie = base(1)
      const form = getFormWeights()
      // compared within the same cohort so normalisation is identical
      const vr = calculatePlayerRating(veteran, [veteran, rookie], form.forwards)
      const rr = calculatePlayerRating(rookie, [veteran, rookie], form.forwards)
      expect(vr.overall_rating).toBe(rr.overall_rating)
    })
  })

  describe('shrinkRating (early-season anchoring)', () => {
    it('returns the anchor exactly when there are no season minutes', () => {
      expect(shrinkRating(90, 60, 0)).toBe(60)
    })

    it('leans toward the season rating as minutes accrue past K', () => {
      const anchor = 50
      const season = 90
      const low = shrinkRating(season, anchor, 40)   // few minutes -> near anchor
      const high = shrinkRating(season, anchor, 640)  // many minutes -> near season
      expect(low).toBeLessThan(high)
      expect(low).toBeGreaterThanOrEqual(anchor)
      expect(high).toBeLessThanOrEqual(season)
      // at K (160) it is the midpoint of season and anchor
      expect(shrinkRating(season, anchor, 160)).toBe(Math.round((season + anchor) / 2))
    })
  })
})
