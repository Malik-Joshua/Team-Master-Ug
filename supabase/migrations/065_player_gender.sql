-- Player gender.
--
-- Needed to split squads into men's and women's (and boys'/girls' at age-grade
-- level). A player's squad is derived from their age group + gender (see
-- lib/squads.ts), e.g. "Senior Men", "Senior Women", "U19 Boys".
-- Nullable because it is unknown for existing/imported players until set.

ALTER TABLE players ADD COLUMN IF NOT EXISTS gender TEXT;

ALTER TABLE players DROP CONSTRAINT IF EXISTS players_gender_chk;
ALTER TABLE players
  ADD CONSTRAINT players_gender_chk CHECK (gender IS NULL OR gender IN ('male', 'female'));
