-- 078 — Allow the 'consent_form' document type.
--
-- The app added 'consent_form' to player_documents (signed consent forms for
-- the consent feature, and signed guardian forms for youth playing-up moves),
-- but the CHECK constraint from migration 072 only allowed the four original
-- ID document types. Inserting a consent_form therefore failed at the DB.
-- Widen the constraint to include it.
DO $$ BEGIN
  ALTER TABLE player_documents DROP CONSTRAINT IF EXISTS player_documents_doc_type_check;
EXCEPTION WHEN undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE player_documents
    ADD CONSTRAINT player_documents_doc_type_check
    CHECK (doc_type IN ('national_id', 'passport', 'passport_photo', 'proof_of_address', 'consent_form'));
EXCEPTION WHEN undefined_table THEN NULL; END $$;
