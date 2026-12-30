-- Youth playing-up: let a coach SUBMIT a more-than-one-age-group move instead of
-- being hard-blocked. The request is created flagged `needs_admin_override` and
-- routed to the admins, who authorize (override) it or reject it — removing the
-- old "go ask an admin to create the request" round-trip.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'squad_move_requests') THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'squad_move_requests' AND column_name = 'needs_admin_override'
    ) THEN
      ALTER TABLE squad_move_requests
        ADD COLUMN needs_admin_override boolean NOT NULL DEFAULT false;
    END IF;
  END IF;
END $$;

-- Pending requests awaiting admin authorization are the ones admins action first.
CREATE INDEX IF NOT EXISTS idx_squad_move_requests_needs_admin_override
  ON squad_move_requests (needs_admin_override)
  WHERE needs_admin_override = true;
