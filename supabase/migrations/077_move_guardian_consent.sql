-- 077 — Guardian consent form for a youth "playing-up" move.
--
-- A minor's move up an age group now requires a SIGNED guardian consent form
-- to be generated, signed, and uploaded before the receiving coach can accept
-- it (an admin may override with a reason). The signed form is stored as a
-- player_documents row (doc_type 'consent_form', migration 072); this column
-- links the specific move request to that uploaded document.
ALTER TABLE squad_move_requests
  ADD COLUMN IF NOT EXISTS guardian_document_id uuid;

DO $$ BEGIN
  ALTER TABLE squad_move_requests
    ADD CONSTRAINT squad_move_requests_guardian_doc_fk
    FOREIGN KEY (guardian_document_id) REFERENCES player_documents(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_table THEN NULL; END $$;
