-- Permanent club-wide player number.
--
-- A player's number is assigned once and NEVER reused — even if the player
-- leaves — so it can link every record (stats, documents, registrations) to
-- the same person for life. It is the integer stored here; the app renders it
-- with the club prefix (e.g. SBP-0001). Backed by a sequence so numbers are
-- monotonic and gaps (from deletes) are never filled in.

-- 1. The allocator. A sequence never reuses a value, which is exactly the
--    "never reused" guarantee we want.
CREATE SEQUENCE IF NOT EXISTS player_number_seq;

-- 2. The column (nullable for now so the backfill can run; the trigger keeps
--    it populated going forward).
ALTER TABLE players ADD COLUMN IF NOT EXISTS player_number INTEGER;

-- 3. Backfill every existing player in join order — earliest-created player
--    gets the lowest number.
WITH ordered AS (
  SELECT id, row_number() OVER (ORDER BY created_at ASC NULLS LAST, id ASC) AS rn
  FROM players
  WHERE player_number IS NULL
)
UPDATE players p
SET player_number = o.rn
FROM ordered o
WHERE p.id = o.id;

-- 4. Move the sequence past the highest number already handed out so the next
--    insert continues cleanly (only when at least one number was assigned —
--    setval's minimum is 1).
DO $$
DECLARE mx integer;
BEGIN
  SELECT COALESCE(MAX(player_number), 0) INTO mx FROM players;
  IF mx > 0 THEN
    PERFORM setval('player_number_seq', mx);
  END IF;
END $$;

-- 5. Enforce uniqueness + fast lookup.
CREATE UNIQUE INDEX IF NOT EXISTS players_player_number_key ON players(player_number);

-- 6. Auto-assign on every new player unless one was supplied explicitly.
CREATE OR REPLACE FUNCTION assign_player_number()
RETURNS trigger AS $$
BEGIN
  IF NEW.player_number IS NULL THEN
    NEW.player_number := nextval('player_number_seq');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_assign_player_number ON players;
CREATE TRIGGER trg_assign_player_number
  BEFORE INSERT ON players
  FOR EACH ROW
  EXECUTE FUNCTION assign_player_number();
