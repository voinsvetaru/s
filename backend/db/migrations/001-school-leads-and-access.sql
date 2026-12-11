CREATE SCHEMA IF NOT EXISTS school;

CREATE TABLE IF NOT EXISTS school.user_role_assignments (
  assignment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'trainer', 'parent', 'student')),
  scope_type text NOT NULL CHECK (scope_type IN ('school', 'group', 'resource')),
  scope_id text,
  granted_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK ((scope_type = 'school' AND scope_id IS NULL) OR (scope_type <> 'school' AND scope_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS user_role_assignments_user_active_idx
  ON school.user_role_assignments (user_id, role) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS school.leads (
  lead_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  contact_name varchar(120) NOT NULL,
  phone varchar(32),
  email varchar(254),
  product_id text NOT NULL CHECK (product_id IN ('GENERAL', 'P1', 'P2', 'P3', 'P4', 'P5')),
  audience varchar(60),
  message varchar(2000),
  source_channel text NOT NULL DEFAULT 'website' CHECK (source_channel = 'website'),
  stage text NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'trial_booked', 'consultation_booked', 'offer_sent', 'paid', 'lost')),
  booking_date date,
  booking_time time,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK ((booking_date IS NULL AND booking_time IS NULL) OR (booking_date IS NOT NULL AND booking_time IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS leads_created_at_idx ON school.leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_stage_idx ON school.leads (stage, created_at DESC);

CREATE TABLE IF NOT EXISTS school.bookings (
  booking_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL UNIQUE REFERENCES school.leads(lead_id) ON DELETE RESTRICT,
  requested_date date NOT NULL,
  requested_time time NOT NULL,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'confirmed', 'cancelled', 'completed', 'no_show')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bookings_requested_at_idx ON school.bookings (requested_date, requested_time);

CREATE TABLE IF NOT EXISTS school.audit_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id text,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  request_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_created_at_idx ON school.audit_events (created_at DESC);

ALTER TABLE school.user_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.user_role_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE school.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.leads FORCE ROW LEVEL SECURITY;
ALTER TABLE school.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.bookings FORCE ROW LEVEL SECURITY;
ALTER TABLE school.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.audit_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS roles_read_self ON school.user_role_assignments;
CREATE POLICY roles_read_self ON school.user_role_assignments
  FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), ''));

DROP POLICY IF EXISTS leads_public_insert ON school.leads;
CREATE POLICY leads_public_insert ON school.leads
  FOR INSERT
  WITH CHECK (current_setting('app.access_mode', true) = 'public_lead');

DROP POLICY IF EXISTS leads_staff_read ON school.leads;
CREATE POLICY leads_staff_read ON school.leads
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS leads_staff_update ON school.leads;
CREATE POLICY leads_staff_update ON school.leads
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS bookings_public_insert ON school.bookings;
CREATE POLICY bookings_public_insert ON school.bookings
  FOR INSERT
  WITH CHECK (current_setting('app.access_mode', true) = 'public_lead');

DROP POLICY IF EXISTS bookings_staff_read ON school.bookings;
CREATE POLICY bookings_staff_read ON school.bookings
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS audit_public_insert ON school.audit_events;
CREATE POLICY audit_public_insert ON school.audit_events
  FOR INSERT
  WITH CHECK (current_setting('app.access_mode', true) = 'public_lead');

DROP POLICY IF EXISTS audit_staff_insert ON school.audit_events;
CREATE POLICY audit_staff_insert ON school.audit_events
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS audit_staff_read ON school.audit_events;
CREATE POLICY audit_staff_read ON school.audit_events
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = NULLIF(current_setting('app.user_id', true), '')
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );

GRANT SELECT ON school.user_role_assignments TO school_runtime;
GRANT SELECT, INSERT, UPDATE ON school.leads TO school_runtime;
GRANT SELECT, INSERT ON school.bookings TO school_runtime;
GRANT SELECT, INSERT ON school.audit_events TO school_runtime;
