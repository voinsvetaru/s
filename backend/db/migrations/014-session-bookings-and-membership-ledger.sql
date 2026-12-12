-- Pass 8: session booking capacity and append-only membership ledger.
-- Forward-only migration. No default capacity/currency and no payment provider assumptions.

ALTER TABLE school.group_sessions
  ADD COLUMN IF NOT EXISTS capacity integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'group_sessions_capacity_positive'
      AND conrelid = 'school.group_sessions'::regclass
  ) THEN
    ALTER TABLE school.group_sessions
      ADD CONSTRAINT group_sessions_capacity_positive
      CHECK (capacity IS NULL OR capacity > 0);
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS school.session_bookings (
  session_booking_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES school.group_sessions(session_id) ON DELETE RESTRICT,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  membership_id uuid NOT NULL REFERENCES school.group_memberships(group_membership_id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'confirmed', 'cancelled', 'attended', 'no_show', 'waitlisted')),
  requested_by_user_id text NOT NULL,
  idempotency_key uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  cancelled_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS session_bookings_active_unique_idx
  ON school.session_bookings(session_id, pupil_id)
  WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS session_bookings_session_status_idx
  ON school.session_bookings(session_id, status);
CREATE INDEX IF NOT EXISTS session_bookings_pupil_created_idx
  ON school.session_bookings(pupil_id, created_at DESC);

ALTER TABLE school.session_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.session_bookings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS session_bookings_read_scope ON school.session_bookings;
CREATE POLICY session_bookings_read_scope ON school.session_bookings
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_sessions gs
        JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
       WHERE gs.session_id = session_bookings.session_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.family_pupils fp
       WHERE fp.pupil_id = session_bookings.pupil_id AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.student_identity_links sil
       WHERE sil.pupil_id = session_bookings.pupil_id
         AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
         AND sil.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS session_bookings_request_insert ON school.session_bookings;
CREATE POLICY session_bookings_request_insert ON school.session_bookings
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      requested_by_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND status = 'requested'
      AND EXISTS (
        SELECT 1
          FROM school.group_sessions gs
          JOIN school.group_memberships gm
            ON gm.group_id = gs.group_id
           AND gm.pupil_id = session_bookings.pupil_id
           AND gm.group_membership_id = session_bookings.membership_id
         WHERE gs.session_id = session_bookings.session_id
           AND gs.status = 'scheduled'
           AND gm.status = 'active'
           AND (gm.starts_on IS NULL OR gm.starts_on <= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date)
           AND (gm.ends_on IS NULL OR gm.ends_on >= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date)
      )
      AND (
        EXISTS (
          SELECT 1 FROM school.family_pupils fp
           WHERE fp.pupil_id = session_bookings.pupil_id AND fp.revoked_at IS NULL
        )
        OR EXISTS (
          SELECT 1 FROM school.student_identity_links sil
           WHERE sil.pupil_id = session_bookings.pupil_id
             AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
             AND sil.revoked_at IS NULL
        )
      )
    )
  );

DROP POLICY IF EXISTS session_bookings_admin_update ON school.session_bookings;
CREATE POLICY session_bookings_controlled_update ON school.session_bookings
  FOR UPDATE TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      requested_by_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND status IN ('requested', 'confirmed')
    )
  )
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      requested_by_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND status = 'cancelled'
    )
  );

GRANT SELECT, INSERT ON school.session_bookings TO school_runtime;
GRANT UPDATE (status, updated_at, confirmed_at, cancelled_at)
  ON school.session_bookings TO school_runtime;
GRANT UPDATE (capacity) ON school.group_sessions TO school_runtime;

CREATE TABLE IF NOT EXISTS school.membership_ledger_entries (
  ledger_entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES school.group_memberships(group_membership_id) ON DELETE RESTRICT,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  entry_type text NOT NULL
    CHECK (entry_type IN ('charge', 'payment', 'credit', 'refund', 'adjustment', 'reversal')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  effective_at timestamptz NOT NULL,
  external_reference varchar(160),
  idempotency_key uuid NOT NULL UNIQUE,
  reverses_entry_id uuid REFERENCES school.membership_ledger_entries(ledger_entry_id) ON DELETE RESTRICT,
  description varchar(240),
  created_by_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((entry_type = 'reversal' AND reverses_entry_id IS NOT NULL)
      OR (entry_type <> 'reversal' AND reverses_entry_id IS NULL))
);

CREATE INDEX IF NOT EXISTS membership_ledger_membership_effective_idx
  ON school.membership_ledger_entries(membership_id, effective_at DESC);
CREATE INDEX IF NOT EXISTS membership_ledger_pupil_effective_idx
  ON school.membership_ledger_entries(pupil_id, effective_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS membership_ledger_single_reversal_idx
  ON school.membership_ledger_entries(reverses_entry_id)
  WHERE reverses_entry_id IS NOT NULL;

ALTER TABLE school.membership_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.membership_ledger_entries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS membership_ledger_read_scope ON school.membership_ledger_entries;
CREATE POLICY membership_ledger_read_scope ON school.membership_ledger_entries
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.family_pupils fp
       WHERE fp.pupil_id = membership_ledger_entries.pupil_id
         AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.student_identity_links sil
       WHERE sil.pupil_id = membership_ledger_entries.pupil_id
         AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
         AND sil.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS membership_ledger_admin_insert ON school.membership_ledger_entries;
CREATE POLICY membership_ledger_admin_insert ON school.membership_ledger_entries
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND created_by_user_id = NULLIF(current_setting('app.user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM school.group_memberships gm
       WHERE gm.group_membership_id = membership_ledger_entries.membership_id
         AND gm.pupil_id = membership_ledger_entries.pupil_id
    )
  );

GRANT SELECT, INSERT ON school.membership_ledger_entries TO school_runtime;

CREATE OR REPLACE FUNCTION school.reject_membership_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, school
AS $$
BEGIN
  RAISE EXCEPTION 'membership ledger is append-only' USING ERRCODE = '55000';
END;
$$;

REVOKE ALL ON FUNCTION school.reject_membership_ledger_mutation() FROM PUBLIC;
CREATE TRIGGER membership_ledger_append_only
  BEFORE UPDATE OR DELETE ON school.membership_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION school.reject_membership_ledger_mutation();

-- The migration owner has no RLS bypass; runtime can append but cannot alter or delete history.

-- Parents/students may append only their own booking lifecycle audit events.
DROP POLICY IF EXISTS audit_booking_actor_insert ON school.audit_events;
CREATE POLICY audit_booking_actor_insert ON school.audit_events
  FOR INSERT TO school_runtime
  WITH CHECK (
    actor_user_id = NULLIF(current_setting('app.user_id', true), '')
    AND action IN ('session_booking.requested', 'session_booking.cancelled')
    AND resource_type = 'session_booking'
    AND EXISTS (
      SELECT 1 FROM school.session_bookings sb
       WHERE sb.session_booking_id = audit_events.resource_id
         AND sb.requested_by_user_id = actor_user_id
    )
  );
