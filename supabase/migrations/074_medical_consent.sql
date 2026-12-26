-- Migration 074: medical info + consent forms (requirement 5).
--
-- Two new tables, both the most sensitive PII in the app, so they are
-- RLS-enabled with NO policies — all access goes through the service-role
-- client AFTER the per-request checks in lib/medical.ts. Nothing here is ever
-- directly readable by an anon/auth client.
--
-- Access model (locked with the client):
--   medical profile:
--     - VIEW full: player (own) + physio + admin + data_admin
--     - VIEW safety flags only (allergies + emergency conditions): coaches
--     - EDIT: player (own) + physio   (admins view but do not edit)
--   consents:
--     - captured electronically (tick-to-accept, timestamp + who) with an
--       OPTIONAL scanned signed form linked from player_documents
--     - minors (under 18 from birth_date) are consented by a guardian

-- One standing medical record per player.
CREATE TABLE IF NOT EXISTS player_medical (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id           uuid NOT NULL UNIQUE REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  blood_group         text,
  allergies           text,   -- safety flag (visible to coaches)
  chronic_conditions  text,   -- safety flag (visible to coaches)
  current_medications text,
  dietary_notes       text,
  gp_name             text,
  gp_phone            text,
  medical_aid_provider text,
  medical_aid_number  text,
  notes               text,
  updated_by          uuid REFERENCES user_profiles(user_id),
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now()
);

-- One row per (player, consent_type). Re-accepting updates the same row.
CREATE TABLE IF NOT EXISTS player_consents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id        uuid NOT NULL REFERENCES user_profiles(user_id) ON DELETE CASCADE,
  consent_type     text NOT NULL CHECK (consent_type IN (
                     'medical_treatment', 'code_of_conduct', 'photography', 'data_protection', 'travel')),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('granted', 'declined', 'pending')),
  accepted_as      text CHECK (accepted_as IN ('self', 'guardian')),
  accepted_by      uuid REFERENCES user_profiles(user_id),
  accepted_by_name text,          -- snapshot of who accepted (guardian name for minors)
  accepted_at      timestamptz,
  document_id      uuid REFERENCES player_documents(id) ON DELETE SET NULL,  -- optional signed upload
  version          text,          -- consent-text version accepted
  notes            text,
  created_at       timestamptz DEFAULT now(),
  updated_at       timestamptz DEFAULT now(),
  UNIQUE (player_id, consent_type)
);

CREATE INDEX IF NOT EXISTS idx_player_consents_player ON player_consents(player_id);

ALTER TABLE player_medical  ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_consents ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: service-role only.
