-- Explicit squad membership + move requests.
--
-- Until now a player's squad was purely DERIVED (age group + gender). This adds
-- an explicit override so coaches can place a player in a specific squad
-- (promote/drop), and records that nobody is left without a home: every current
-- player is put in the Senior team so we don't lose the data we hold on them.
--
-- Effective squad (see lib/squads.ts effectiveSquad):
--   age group = squad_age_group  OR  derived age group
--   gender    = squad_gender     OR  the player's own gender
-- so defaulting a player to 'Senior' with no squad_gender still shows
-- "Senior Men"/"Senior Women" once their gender is known.

ALTER TABLE players ADD COLUMN IF NOT EXISTS squad_age_group text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS squad_gender    text;

ALTER TABLE players DROP CONSTRAINT IF EXISTS players_squad_ag_chk;
ALTER TABLE players
  ADD CONSTRAINT players_squad_ag_chk CHECK (squad_age_group IS NULL OR squad_age_group IN ('U13', 'U15', 'U17', 'U19', 'Senior'));
ALTER TABLE players DROP CONSTRAINT IF EXISTS players_squad_gender_chk;
ALTER TABLE players
  ADD CONSTRAINT players_squad_gender_chk CHECK (squad_gender IS NULL OR squad_gender IN ('male', 'female'));

-- Put every current player in the Senior team (gender stays dynamic until set).
UPDATE players SET squad_age_group = 'Senior' WHERE squad_age_group IS NULL;

-- Move requests: a coach asks to move a player into another squad; the coach of
-- the receiving squad (or an admin) accepts or rejects.
CREATE TABLE IF NOT EXISTS squad_move_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_user_id uuid NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  from_age_group text,
  from_gender    text,
  to_age_group   text NOT NULL CHECK (to_age_group IN ('U13', 'U15', 'U17', 'U19', 'Senior')),
  to_gender      text NOT NULL CHECK (to_gender IN ('male', 'female')),
  requested_by   uuid NOT NULL REFERENCES user_profiles(user_id),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  note           text,
  decided_by     uuid REFERENCES user_profiles(user_id),
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS squad_move_requests_status_idx ON squad_move_requests(status);
CREATE INDEX IF NOT EXISTS squad_move_requests_player_idx ON squad_move_requests(player_user_id);

-- Only one open request per player at a time.
CREATE UNIQUE INDEX IF NOT EXISTS squad_move_requests_one_pending
  ON squad_move_requests(player_user_id) WHERE status = 'pending';

-- Service-role API routes only.
ALTER TABLE squad_move_requests ENABLE ROW LEVEL SECURITY;
