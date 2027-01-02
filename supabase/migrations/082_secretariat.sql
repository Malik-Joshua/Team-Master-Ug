-- ============================================================================
-- 082 — Secretariat: administrative coordination department
-- ============================================================================
-- The Secretariat role (added in 081) is the club's central administrative
-- department. This migration adds the tables behind its modules:
--   communications   club_announcements
--   meetings/gov.    club_meetings, club_meeting_agenda_items,
--                    club_meeting_attendees, club_resolutions, club_action_items
--   documents        club_documents
--   compliance       club_compliance_items
--   audit trail      club_audit_log
--
-- Membership management and fixtures/competition administration reuse the
-- existing user_profiles / players / matches tables (no new storage needed).
--
-- All tables: RLS enabled with NO policies — every access goes through the
-- service-role API routes under /api/secretariat, which enforce the role
-- checks. This matches the rest of the app (squad_coaches, legacy_*, etc.).
-- ============================================================================

-- ---- Communications ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS club_announcements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  -- who it's aimed at
  audience    text NOT NULL DEFAULT 'club_wide'
              CHECK (audience IN ('club_wide','players','staff','coaches','committee','federation')),
  -- what kind of communication
  category    text NOT NULL DEFAULT 'announcement'
              CHECK (category IN ('announcement','notification','correspondence','federation','meeting_invite')),
  pinned      boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES user_profiles(user_id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX IF NOT EXISTS club_announcements_created_idx ON club_announcements(created_at DESC);

-- ---- Meetings & governance --------------------------------------------------
CREATE TABLE IF NOT EXISTS club_meetings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL,
  meeting_type  text NOT NULL DEFAULT 'committee'
                CHECK (meeting_type IN ('committee','board','agm','general','other')),
  scheduled_at  timestamptz,
  location      text,
  status        text NOT NULL DEFAULT 'scheduled'
                CHECK (status IN ('scheduled','held','cancelled')),
  minutes       text,
  created_by    uuid REFERENCES user_profiles(user_id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_meetings_sched_idx ON club_meetings(scheduled_at);

CREATE TABLE IF NOT EXISTS club_meeting_agenda_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  uuid NOT NULL REFERENCES club_meetings(id) ON DELETE CASCADE,
  position    int NOT NULL DEFAULT 0,
  title       text NOT NULL,
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_agenda_meeting_idx ON club_meeting_agenda_items(meeting_id);

CREATE TABLE IF NOT EXISTS club_meeting_attendees (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  uuid NOT NULL REFERENCES club_meetings(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES user_profiles(user_id),
  name        text NOT NULL,
  present     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_attendees_meeting_idx ON club_meeting_attendees(meeting_id);

CREATE TABLE IF NOT EXISTS club_resolutions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id  uuid REFERENCES club_meetings(id) ON DELETE SET NULL,
  title       text NOT NULL,
  detail      text,
  passed      boolean NOT NULL DEFAULT true,
  decided_at  date,
  created_by  uuid REFERENCES user_profiles(user_id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS club_action_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id    uuid REFERENCES club_meetings(id) ON DELETE SET NULL,
  description   text NOT NULL,
  assigned_to   uuid REFERENCES user_profiles(user_id),
  assignee_name text,
  due_date      date,
  status        text NOT NULL DEFAULT 'open'
                CHECK (status IN ('open','in_progress','done','cancelled')),
  created_by    uuid REFERENCES user_profiles(user_id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS club_action_status_idx ON club_action_items(status);

-- ---- Document management ----------------------------------------------------
CREATE TABLE IF NOT EXISTS club_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL,
  category     text NOT NULL DEFAULT 'other'
               CHECK (category IN ('constitution','registration','correspondence','competition','minutes','report','compliance','other')),
  storage_path text,              -- path in the private documents bucket (if uploaded)
  file_name    text,
  notes        text,
  status       text NOT NULL DEFAULT 'submitted'
               CHECK (status IN ('draft','submitted','approved','archived')),
  uploaded_by  uuid REFERENCES user_profiles(user_id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz
);
CREATE INDEX IF NOT EXISTS club_documents_cat_idx ON club_documents(category);

-- ---- Compliance tracker -----------------------------------------------------
CREATE TABLE IF NOT EXISTS club_compliance_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text NOT NULL,
  category     text NOT NULL DEFAULT 'other'
               CHECK (category IN ('registration','insurance','safeguarding','federation','license','tax','other')),
  due_date     date,
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','submitted','approved','waived')),
  responsible  text,
  document_id  uuid REFERENCES club_documents(id) ON DELETE SET NULL,
  notes        text,
  created_by   uuid REFERENCES user_profiles(user_id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS club_compliance_due_idx ON club_compliance_items(due_date);

-- ---- Audit trail ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS club_audit_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES user_profiles(user_id),
  actor_name   text,
  action       text NOT NULL CHECK (action IN ('create','edit','approve','reject','archive','delete','status')),
  entity_type  text NOT NULL,
  entity_id    uuid,
  entity_label text,
  detail       text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS club_audit_created_idx ON club_audit_log(created_at DESC);

-- RLS on, no policies: service-role API access only.
ALTER TABLE club_announcements        ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_meetings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_meeting_agenda_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_meeting_attendees    ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_resolutions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_action_items         ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_documents            ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_compliance_items     ENABLE ROW LEVEL SECURITY;
ALTER TABLE club_audit_log            ENABLE ROW LEVEL SECURITY;
