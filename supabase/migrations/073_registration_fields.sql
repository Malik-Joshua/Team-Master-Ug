-- Migration 073: registration profile fields (requirement 4).
--
-- Extra fields captured when registering a player, beyond the existing
-- name / phone / gender / birth_date / emergency contact:
--   - id_number: national ID or passport number (the text that sits alongside
--     the uploaded ID document from migration 072)
--   - guardian_*: guardian / next-of-kin CONTACT details, important for minors.
--     (Medical info and consent forms are a separate requirement — #5.)
--
-- Editable by the player (own) and by data_admin / admin via the player form.

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS id_number             text,
  ADD COLUMN IF NOT EXISTS guardian_name         text,
  ADD COLUMN IF NOT EXISTS guardian_relationship text,
  ADD COLUMN IF NOT EXISTS guardian_phone        text,
  ADD COLUMN IF NOT EXISTS guardian_email        text;
