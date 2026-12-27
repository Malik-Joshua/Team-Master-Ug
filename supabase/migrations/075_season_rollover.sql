-- Season rollover.
--
-- "Current season" was, until now, derived purely from the calendar
-- (club_settings.season_start_month, see lib/season.ts). Rollover gives the
-- admin explicit control: a stored current_season_year they advance with a
-- reviewed end-of-season action that
--   (1) SNAPSHOTS the closing season's player + club totals as a permanent,
--       stable historical record (live rows are never deleted, so snapshots are
--       a frozen *report* — they are NOT re-added to career math, which already
--       counts the live rows),
--   (2) applies admin-confirmed squad advancements (age-up) + leaver archiving,
--   (3) advances current_season_year and notifies the club.
--
-- getActiveSeasonYear() prefers current_season_year and falls back to the
-- calendar value when it is NULL, so nothing breaks before this is run or set.

-- 1. The admin-controlled current season (NULL → fall back to calendar-derived).
ALTER TABLE club_settings
  ADD COLUMN IF NOT EXISTS current_season_year INTEGER;

-- 2. Per-player snapshot of a finished season's totals (a frozen report).
--    player_id is nullable + player_name is a snapshot so a record survives even
--    if the player account is later removed.
CREATE TABLE IF NOT EXISTS season_player_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_year INTEGER NOT NULL,
  player_id UUID REFERENCES user_profiles(user_id) ON DELETE SET NULL,
  player_name TEXT NOT NULL,
  squad_age_group TEXT,
  squad_gender TEXT,
  games INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  tackles INTEGER NOT NULL DEFAULT 0,
  minutes INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  present INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
-- At most one snapshot per player per season (re-running a snapshot replaces it).
CREATE UNIQUE INDEX IF NOT EXISTS uq_season_player_snapshot
  ON season_player_snapshots (season_year, player_id) WHERE player_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_season_player_snapshot_year ON season_player_snapshots (season_year);

-- 3. Per-season club record snapshot.
CREATE TABLE IF NOT EXISTS season_club_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_year INTEGER NOT NULL UNIQUE,
  played INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  points_for INTEGER NOT NULL DEFAULT 0,
  points_against INTEGER NOT NULL DEFAULT 0,
  tries_for INTEGER NOT NULL DEFAULT 0,
  player_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Light audit of each rollover.
CREATE TABLE IF NOT EXISTS season_rollovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_season INTEGER NOT NULL,
  to_season INTEGER NOT NULL,
  players_snapshotted INTEGER NOT NULL DEFAULT 0,
  squads_advanced INTEGER NOT NULL DEFAULT 0,
  players_archived INTEGER NOT NULL DEFAULT 0,
  rolled_by UUID REFERENCES user_profiles(user_id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- RLS: enable with no policies → service-role only. All access flows through
-- the season API after an admin check (see lib/seasonRollover.ts).
ALTER TABLE season_player_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE season_club_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE season_rollovers ENABLE ROW LEVEL SECURITY;
