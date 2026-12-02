-- Squad coaches: which coach(es) are responsible for which squad.
--
-- A squad is identified by (age_group, gender) — the same identity the roster
-- derives for each player (see lib/squads.ts). A coach can be assigned to
-- several squads (e.g. a senior coach over Senior Men + Senior Women). The
-- admin assigns and drops these. A coach's roster/dashboard is then scoped to
-- the players whose derived squad is one they coach.
--
-- Player membership itself stays DERIVED (age group + gender, recalculated each
-- season) so progression through the age groups is automatic; this table only
-- records the coach→squad responsibility.

CREATE TABLE IF NOT EXISTS squad_coaches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_user_id uuid NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  age_group     text NOT NULL CHECK (age_group IN ('U13', 'U15', 'U17', 'U19', 'Senior')),
  gender        text NOT NULL CHECK (gender IN ('male', 'female')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    uuid REFERENCES user_profiles(user_id),
  UNIQUE (coach_user_id, age_group, gender)
);

CREATE INDEX IF NOT EXISTS squad_coaches_coach_idx ON squad_coaches(coach_user_id);

-- RLS on with no policies: all access goes through the service-role API routes
-- (app/api/admin/squad-coaches, /api/my-squads), same pattern as the rest of
-- the app. This denies direct client access by default.
ALTER TABLE squad_coaches ENABLE ROW LEVEL SECURITY;
