-- Match selection emails + "confirm squad" step.
-- Each selected player can confirm availability for the fixture they were picked
-- for, via a tokenised link in the email (no login needed) or in-app.
ALTER TABLE fixture_team_selections
  ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (availability_status IN ('pending', 'available', 'unavailable')),
  ADD COLUMN IF NOT EXISTS availability_responded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS confirm_token UUID NOT NULL DEFAULT gen_random_uuid();

-- The email link looks a player up by this token, so it must be fast + unique.
CREATE UNIQUE INDEX IF NOT EXISTS idx_fts_confirm_token
  ON fixture_team_selections (confirm_token);
