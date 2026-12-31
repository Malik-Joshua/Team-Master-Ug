-- Migration 080: fitness tests (real data source for the "fitness" metric).
--
-- Until now the rating engine's "fitness" input was a proxy: a player's
-- training attendance over the last 4 weeks. That measures availability, not
-- conditioning. This table lets the PHYSIO (or an S&C coach) record a real,
-- dated fitness score for a player, which the rating engine then uses (decayed
-- by age) in place of the attendance proxy.
--
-- Access model (locked with the client):
--   - RECORD / EDIT / DELETE: physio + admin + data_admin
--   - VIEW: player (own) + physio + admin + data_admin + coaches
--   All access goes through the service-role client AFTER the per-request
--   checks in lib/fitnessTests.ts (RLS-enabled, no policies — same pattern as
--   player_medical).
--
-- The score is a normalised 0-100 fitness level (the physio sets it from
-- whatever standardised test they ran — beep/yo-yo level, bronco or sprint
-- time, etc.). The raw test type / value / unit are stored alongside purely
-- for the record; the engine only consumes `score`.

CREATE TABLE IF NOT EXISTS fitness_tests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id    uuid NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  test_date    date NOT NULL DEFAULT CURRENT_DATE,
  score        numeric NOT NULL CHECK (score >= 0 AND score <= 100),
  test_type    text,     -- optional label: 'beep', 'yoyo', 'bronco', 'sprint', 'other'
  raw_value    numeric,  -- optional raw measurement (e.g. beep level 11.5, bronco 4:52 -> 292s)
  raw_unit     text,     -- optional unit for raw_value ('level', 'sec', 'm', ...)
  season_year  integer,  -- season this test belongs to (derived from test_date on insert)
  notes        text,
  recorded_by  uuid REFERENCES user_profiles(user_id),
  created_at   timestamptz DEFAULT now(),
  updated_at   timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fitness_tests_player      ON fitness_tests(player_id, test_date DESC);
CREATE INDEX IF NOT EXISTS idx_fitness_tests_season      ON fitness_tests(season_year);

ALTER TABLE fitness_tests ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: all access is via the service-role client, gated by
-- lib/fitnessTests.ts.
