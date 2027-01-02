-- ============================================================================
-- 081 — Strength & Conditioning coach + Secretariat roles
-- ============================================================================
-- Adds two new first-class roles so TeamMaster's role set matches the club's
-- actual structure:
--
--   sc_coach     Strength & Conditioning coach. Shares the Coach UI/UX and is
--                assignable to squads (reuses squad_coaches), but is the owner
--                of the Fitness feature — recording and tracking fitness tests
--                for the players in their squad(s).
--
--   secretariat  Club secretariat. The central administrative coordination
--                department: membership records, fixtures/competition admin,
--                official communications, meetings & governance, document
--                management, compliance and administrative reporting. Does NOT
--                override coaching/tactical decisions.
--
-- Like the earlier role additions (050 asst_coach, 027 club_captain) this only
-- needs to widen the CHECK constraints; the application code carries the
-- per-role permissions, routes and RLS-adjacent API gates.
-- ============================================================================

ALTER TABLE user_profiles DROP CONSTRAINT IF EXISTS user_profiles_role_check;
ALTER TABLE user_profiles
  ADD CONSTRAINT user_profiles_role_check
  CHECK (role IN (
    'player', 'coach', 'asst_coach', 'sc_coach',
    'data_admin', 'finance_admin', 'admin', 'physio',
    'club_captain', 'secretariat'
  ));

-- Staff self-signup table (028) carries its own role CHECK — widen it too so
-- invited S&C coaches and secretariat staff can complete signup.
ALTER TABLE pending_signups DROP CONSTRAINT IF EXISTS pending_signups_role_check;
ALTER TABLE pending_signups
  ADD CONSTRAINT pending_signups_role_check
  CHECK (role IN (
    'player', 'coach', 'asst_coach', 'sc_coach',
    'data_admin', 'finance_admin', 'admin', 'physio',
    'club_captain', 'secretariat'
  ));
