-- Pass25: provider-neutral notification outbox. It stores event references only,
-- never recipient email addresses, message bodies, invitation tokens or reset links.
CREATE TABLE school.notification_outbox (
  notification_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id text NOT NULL REFERENCES auth."user"(id) ON DELETE RESTRICT,
  event_key text NOT NULL CHECK (event_key IN (
    'session_booking.requested',
    'session_booking.confirmed',
    'session_booking.cancelled'
  )),
  aggregate_type text NOT NULL CHECK (aggregate_type = 'session_booking'),
  aggregate_id uuid NOT NULL,
  idempotency_key varchar(512) NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'blocked')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 10),
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error_code varchar(80),
  provider_message_id varchar(160),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  CHECK ((status = 'sent' AND sent_at IS NOT NULL) OR (status <> 'sent' AND sent_at IS NULL))
);

CREATE INDEX notification_outbox_pending_idx
  ON school.notification_outbox (available_at, created_at)
  WHERE status = 'pending';
CREATE INDEX notification_outbox_recipient_idx
  ON school.notification_outbox (recipient_user_id, created_at DESC);

ALTER TABLE school.notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.notification_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_outbox_read_scope ON school.notification_outbox;
CREATE POLICY notification_outbox_read_scope ON school.notification_outbox
  FOR SELECT TO school_runtime
  USING (
    recipient_user_id = school.current_user_id()
    OR school.has_school_role(ARRAY['owner', 'admin']::text[])
  );

DROP POLICY IF EXISTS notification_outbox_insert_scope ON school.notification_outbox;
CREATE POLICY notification_outbox_insert_scope ON school.notification_outbox
  FOR INSERT TO school_runtime
  WITH CHECK (
    recipient_user_id = school.current_user_id()
    OR school.has_school_role(ARRAY['owner', 'admin']::text[])
  );

DROP POLICY IF EXISTS notification_outbox_admin_update ON school.notification_outbox;
CREATE POLICY notification_outbox_admin_update ON school.notification_outbox
  FOR UPDATE TO school_runtime
  USING (school.has_school_role(ARRAY['owner', 'admin']::text[]))
  WITH CHECK (school.has_school_role(ARRAY['owner', 'admin']::text[]));

DROP POLICY IF EXISTS operator_manage_notification_outbox ON school.notification_outbox;
CREATE POLICY operator_manage_notification_outbox ON school.notification_outbox
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

GRANT SELECT, INSERT ON school.notification_outbox TO school_runtime;
GRANT UPDATE (status, attempt_count, available_at, last_error_code, provider_message_id, updated_at, sent_at)
  ON school.notification_outbox TO school_runtime;

COMMENT ON TABLE school.notification_outbox IS
  'Provider-neutral notification queue. Stores recipient user ID and aggregate references only; no email, message body, reset URL or invitation token.';
