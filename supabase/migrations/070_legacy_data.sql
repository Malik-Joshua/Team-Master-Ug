-- Legacy (pre-TeamMaster) history.
--
-- A club adopting TeamMaster starts with zero rows, so every derived stat is 0.
-- This lets them carry their real career/club history over so totals reflect
-- the truth ("112 caps", past W/L record, honours). Everything here is:
--   • flagged legacy (source='legacy'),
--   • tagged to a season (its start YEAR — labels like "2023/24" are derived in
--     lib/season.ts from the club's season_start_month),
--   • attributed (created_by), and
--   • optionally backed by a scanned source document (legacy_documents).
--
-- Reconciliation rule (see lib/legacyStats.ts): a metric is carried EITHER as a
-- season baseline number here OR as detailed rows in the live tables (tagged
-- source='legacy'), never both — so nothing is ever double-counted. Displayed
-- total = live rows + legacy baselines.

-- 1. Per-player, per-season opening balances (Model A). player_id is nullable
--    because legacy often covers retired/younger players with no account yet;
--    player_name is the snapshot so a figure can be entered now and linked to a
--    real player record later.
CREATE TABLE IF NOT EXISTS legacy_player_season_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id UUID REFERENCES players(user_id) ON DELETE SET NULL,
  player_name TEXT NOT NULL,
  season_year INTEGER NOT NULL,
  caps INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  tackles_made INTEGER NOT NULL DEFAULT 0,
  minutes_played INTEGER NOT NULL DEFAULT 0,
  ball_carries INTEGER NOT NULL DEFAULT 0,
  yellow_cards INTEGER NOT NULL DEFAULT 0,
  red_cards INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  training_sessions INTEGER NOT NULL DEFAULT 0,
  training_present INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'legacy',
  source_document_id UUID,
  notes TEXT,
  created_by UUID REFERENCES user_profiles(user_id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
-- At most one baseline per linked player per season. (Named-only rows, where
-- player_id IS NULL, are not constrained — they're reconciled once linked.)
CREATE UNIQUE INDEX IF NOT EXISTS uq_legacy_player_season
  ON legacy_player_season_stats (player_id, season_year) WHERE player_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_legacy_player_season_year ON legacy_player_season_stats (season_year);
CREATE INDEX IF NOT EXISTS idx_legacy_player_season_player ON legacy_player_season_stats (player_id);

-- 2. Per-season club record + honours.
CREATE TABLE IF NOT EXISTS legacy_club_season_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_year INTEGER NOT NULL UNIQUE,
  played INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  drawn INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  points_for INTEGER NOT NULL DEFAULT 0,
  points_against INTEGER NOT NULL DEFAULT 0,
  tries_for INTEGER NOT NULL DEFAULT 0,
  tries_against INTEGER NOT NULL DEFAULT 0,
  honours TEXT,
  source TEXT NOT NULL DEFAULT 'legacy',
  source_document_id UUID,
  notes TEXT,
  created_by UUID REFERENCES user_profiles(user_id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. Uploaded scans/photos/PDFs and the AI-extraction review lifecycle:
--    uploaded → extracted (AI draft in extracted_json) → reviewed (admin edited)
--    → applied (written into the tables above / live tables) → archived.
CREATE TABLE IF NOT EXISTS legacy_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN ('player_stats','match_stats','attendance','fixtures','club_record','honours')),
  season_year INTEGER,
  file_url TEXT,
  file_name TEXT,
  status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','extracted','reviewed','applied','archived')),
  extracted_json JSONB,
  notes TEXT,
  created_by UUID REFERENCES user_profiles(user_id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_legacy_documents_status ON legacy_documents (status);

-- 4. Tag the live record tables so optional detailed (Model B) legacy rows are
--    distinguishable and season-aware. Defaults keep every existing/live row as
--    source='live', so this is a no-op for current data.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'live';
ALTER TABLE matches ADD COLUMN IF NOT EXISTS season_year INTEGER;
ALTER TABLE match_stats ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'live';
ALTER TABLE training_sessions ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'live';

-- RLS: enable with no policies → service-role only. All access flows through
-- authenticated API routes that check the caller's role (admin/data_admin).
ALTER TABLE legacy_player_season_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE legacy_club_season_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE legacy_documents ENABLE ROW LEVEL SECURITY;
