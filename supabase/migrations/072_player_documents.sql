-- Migration 072: player_documents — access-controlled registration documents.
--
-- Stores a player's registration/identity documents in a PRIVATE storage
-- bucket. Nothing is ever public: downloads happen only through short-lived
-- signed URLs minted server-side after an access check (player sees own;
-- data_admin + admin see all; coaches never). Each upload starts 'pending'
-- and the Data Admin verifies or rejects it (with a reason) — a real audit
-- trail, mirroring the legacy-data "a human confirms" rule.

CREATE TABLE IF NOT EXISTS player_documents (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The player the document belongs to (user_profiles.user_id).
  player_id    uuid        NOT NULL,
  -- What kind of document this is.
  doc_type     text        NOT NULL CHECK (doc_type IN (
                             'national_id', 'passport', 'passport_photo', 'proof_of_address'
                           )),
  file_name    text        NOT NULL,
  storage_path text        NOT NULL,          -- path inside the private bucket
  mime_type    text,
  file_size    integer,
  -- Verification lifecycle.
  status       text        NOT NULL DEFAULT 'pending' CHECK (status IN (
                             'pending', 'verified', 'rejected'
                           )),
  review_note  text,                          -- reason, esp. on rejection
  uploaded_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_by  uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at  timestamptz,
  uploaded_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_documents_player_idx ON player_documents (player_id);
CREATE INDEX IF NOT EXISTS player_documents_status_idx ON player_documents (status);

-- RLS on, NO policies: these rows are reached only through the service-role
-- key in our API routes, which enforce the access rules above. (Matches the
-- other sensitive tables: legacy_*, squad_coaches, record_squads.)
ALTER TABLE player_documents ENABLE ROW LEVEL SECURITY;

-- Private bucket for the actual files. public=false → no public URLs; access
-- is via service-role signed URLs only. 10 MB cap; common ID/photo/scan types.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'player-documents',
  'player-documents',
  false,
  10485760,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'application/pdf'
  ]
) ON CONFLICT (id) DO NOTHING;

-- No storage.objects policies are added on purpose: the bucket stays reachable
-- only by the service role (which our routes use after checking the caller),
-- so a logged-in user cannot list or read another player's files directly.
