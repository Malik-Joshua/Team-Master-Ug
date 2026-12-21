-- 069_record_squads.sql
-- Multi-squad tagging for records. A training session, gym session, or match
-- can belong to ONE squad (the common case) or SEVERAL (a joint session where
-- squads train together). Rather than alter three tables, one junction table
-- links any record to the squads it concerns. A squad is an (age_group, gender)
-- pair, matching the players/squad_coaches model.

CREATE TABLE IF NOT EXISTS record_squads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type TEXT NOT NULL CHECK (record_type IN ('training', 'gym', 'match')),
  record_id UUID NOT NULL,
  age_group TEXT NOT NULL CHECK (age_group IN ('U13', 'U15', 'U17', 'U19', 'Senior')),
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (record_type, record_id, age_group, gender)
);

CREATE INDEX IF NOT EXISTS record_squads_by_record ON record_squads (record_type, record_id);
CREATE INDEX IF NOT EXISTS record_squads_by_squad ON record_squads (record_type, age_group, gender);

-- Service-role only (API routes check auth + role, then use the service key).
ALTER TABLE record_squads ENABLE ROW LEVEL SECURITY;

-- Backfill: every existing record predates squads, so it belonged to the senior
-- side. Current players are all "Senior" with gender not yet set, and the roster
-- lists them under both Senior Men and Senior Women, so tag existing records to
-- BOTH — no history is lost whichever gender a player ends up with. New records
-- get tagged explicitly going forward.
INSERT INTO record_squads (record_type, record_id, age_group, gender)
SELECT 'training', id, 'Senior', g.gender
FROM training_sessions
CROSS JOIN (VALUES ('male'), ('female')) AS g(gender)
ON CONFLICT DO NOTHING;

INSERT INTO record_squads (record_type, record_id, age_group, gender)
SELECT 'gym', id, 'Senior', g.gender
FROM gym_schedules
CROSS JOIN (VALUES ('male'), ('female')) AS g(gender)
ON CONFLICT DO NOTHING;

INSERT INTO record_squads (record_type, record_id, age_group, gender)
SELECT 'match', id, 'Senior', g.gender
FROM matches
CROSS JOIN (VALUES ('male'), ('female')) AS g(gender)
ON CONFLICT DO NOTHING;
