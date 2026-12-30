-- 076 — Youth playing-up rules, roster-only players, dual registration,
-- and bio-banding notes. One migration for the whole deferred-requirements
-- batch so there's a single SQL run.
--
-- 1. Dual registration — a player can be officially registered in a SECOND
--    squad (e.g. U19 + Senior). Primary stays squad_age_group/squad_gender
--    (migration 068); these are the optional secondary squad.
ALTER TABLE players ADD COLUMN IF NOT EXISTS secondary_squad_age_group text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS secondary_squad_gender    text;

DO $$ BEGIN
  ALTER TABLE players
    ADD CONSTRAINT players_secondary_squad_ag_chk
    CHECK (secondary_squad_age_group IS NULL OR secondary_squad_age_group IN ('U13','U15','U17','U19','Senior'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE players
    ADD CONSTRAINT players_secondary_squad_gender_chk
    CHECK (secondary_squad_gender IS NULL OR secondary_squad_gender IN ('male','female'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Roster-only (login-less) players — minors/imports who never log in.
--    They still have a user_profiles row (and an internal placeholder auth
--    user) so every existing query keeps working; this flag drives UI that
--    hides credential/login features and suppresses login emails.
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS roster_only boolean NOT NULL DEFAULT false;

-- 3. Bio-banding — an advisory note on physical maturity, so staff can review
--    younger groups against the relative-age effect. Free text, no logic.
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS bio_band_note text;

-- 4. Youth playing-up controls on move requests:
--    - guardian_approved / guardian_note: the approver attests that written
--      guardian approval is on file when accepting a MINOR's move up.
--    - override_by_admin / override_reason: an admin force-allowing a jump of
--      more than one age group (coaches are hard-blocked from such a request).
--    - is_minor_move / bands_up: snapshot context for the audit trail.
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS guardian_approved boolean NOT NULL DEFAULT false;
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS guardian_note     text;
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS override_by_admin boolean NOT NULL DEFAULT false;
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS override_reason   text;
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS is_minor_move     boolean NOT NULL DEFAULT false;
ALTER TABLE squad_move_requests ADD COLUMN IF NOT EXISTS bands_up          integer NOT NULL DEFAULT 0;
