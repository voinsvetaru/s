-- Pass 11: membership lifecycle history, controlled transitions and read-only ledger projection.
-- Dates remain inclusive; expiry is derived in Europe/Moscow and does not mutate rows automatically.
-- Financial sign convention in the projection is explicitly provisional; adjustments are not netted.

ALTER TABLE school.group_memberships
  DROP CONSTRAINT IF EXISTS group_memberships_status_check;

ALTER TABLE school.group_memberships
  ADD CONSTRAINT group_memberships_status_check
  CHECK (status IN ('active', 'paused', 'completed', 'cancelled'));

ALTER TABLE school.group_memberships
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

-- A paused membership still occupies the pupil/group lifecycle slot. A new active term
-- must be created through the renewal workflow after the prior membership is terminal.
DROP INDEX IF EXISTS school.group_memberships_active_unique_idx;
CREATE UNIQUE INDEX IF NOT EXISTS group_memberships_current_unique_idx
  ON school.group_memberships (group_id, pupil_id)
  WHERE status IN ('active', 'paused');

CREATE TABLE IF NOT EXISTS school.membership_lifecycle_events (
  membership_event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES school.group_memberships(group_membership_id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'created', 'paused', 'resumed', 'completed', 'cancelled',
    'date_adjusted', 'expired', 'renewed'
  )),
  old_status text CHECK (old_status IS NULL OR old_status IN ('active', 'paused', 'completed', 'cancelled')),
  new_status text CHECK (new_status IS NULL OR new_status IN ('active', 'paused', 'completed', 'cancelled')),
  old_starts_on date,
  new_starts_on date,
  old_ends_on date,
  new_ends_on date,
  effective_on date NOT NULL,
  related_membership_id uuid REFERENCES school.group_memberships(group_membership_id) ON DELETE RESTRICT,
  reason varchar(240),
  actor_user_id text NOT NULL,
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (related_membership_id IS NULL OR related_membership_id <> membership_id)
);

CREATE INDEX IF NOT EXISTS membership_lifecycle_events_membership_created_idx
  ON school.membership_lifecycle_events (membership_id, created_at DESC);

ALTER TABLE school.membership_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.membership_lifecycle_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS membership_lifecycle_events_read_scope ON school.membership_lifecycle_events;
CREATE POLICY membership_lifecycle_events_read_scope ON school.membership_lifecycle_events
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_memberships gm
        JOIN school.family_pupils fp ON fp.pupil_id = gm.pupil_id
       WHERE gm.group_membership_id = membership_lifecycle_events.membership_id
         AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1
        FROM school.group_memberships gm
        JOIN school.student_identity_links sil ON sil.pupil_id = gm.pupil_id
       WHERE gm.group_membership_id = membership_lifecycle_events.membership_id
         AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
         AND sil.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS membership_lifecycle_events_admin_insert ON school.membership_lifecycle_events;
CREATE POLICY membership_lifecycle_events_admin_insert ON school.membership_lifecycle_events
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND actor_user_id = NULLIF(current_setting('app.user_id', true), '')
  );

DROP POLICY IF EXISTS operator_manage_membership_lifecycle_events ON school.membership_lifecycle_events;
CREATE POLICY operator_manage_membership_lifecycle_events ON school.membership_lifecycle_events
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

GRANT SELECT, INSERT ON school.membership_lifecycle_events TO school_runtime;

CREATE OR REPLACE FUNCTION school.reject_membership_lifecycle_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, school
AS $fn$
BEGIN
  RAISE EXCEPTION 'membership lifecycle history is append-only' USING ERRCODE = '55000';
END;
$fn$;

REVOKE ALL ON FUNCTION school.reject_membership_lifecycle_event_mutation() FROM PUBLIC;
DROP TRIGGER IF EXISTS membership_lifecycle_events_append_only ON school.membership_lifecycle_events;
CREATE TRIGGER membership_lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON school.membership_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION school.reject_membership_lifecycle_event_mutation();

-- Historical membership visibility must not be lost through joined pupil/group RLS.
DROP POLICY IF EXISTS pupils_read_scope ON school.pupils;
CREATE POLICY pupils_read_scope ON school.pupils
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.family_pupils fp
       WHERE fp.pupil_id = pupils.pupil_id AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.student_identity_links sil
       WHERE sil.pupil_id = pupils.pupil_id
         AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
         AND sil.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.group_memberships gm
       WHERE gm.pupil_id = pupils.pupil_id AND gm.status = 'active'
    )
  );

DROP POLICY IF EXISTS training_groups_read_scope ON school.training_groups;
CREATE POLICY training_groups_read_scope ON school.training_groups
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.group_trainer_assignments gta
       WHERE gta.group_id = training_groups.group_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.group_memberships gm
       WHERE gm.group_id = training_groups.group_id
    )
  );

-- Parents and students retain read access to their own historical memberships.
-- Trainers retain access to their assigned group's roster, but not lifecycle reason/event details.
DROP POLICY IF EXISTS group_memberships_read_scope ON school.group_memberships;
CREATE POLICY group_memberships_read_scope ON school.group_memberships
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.family_pupils fp
       WHERE fp.pupil_id = group_memberships.pupil_id AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.student_identity_links sil
       WHERE sil.pupil_id = group_memberships.pupil_id
         AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
         AND sil.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.group_trainer_assignments gta
       WHERE gta.group_id = group_memberships.group_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
    )
  );

CREATE OR REPLACE FUNCTION school.active_membership_targets(p_group_id uuid, p_pupil_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $fn$
  SELECT EXISTS (
    SELECT 1 FROM school.training_groups g
     WHERE g.group_id = p_group_id AND g.status = 'active'
  ) AND EXISTS (
    SELECT 1 FROM school.pupils p
     WHERE p.pupil_id = p_pupil_id AND p.status = 'active'
  );
$fn$;

REVOKE ALL ON FUNCTION school.active_membership_targets(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.active_membership_targets(uuid, uuid) TO school_runtime;

DROP POLICY IF EXISTS group_memberships_admin_insert ON school.group_memberships;
CREATE POLICY group_memberships_admin_insert ON school.group_memberships
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND school.active_membership_targets(group_memberships.group_id, group_memberships.pupil_id)
  );

DROP POLICY IF EXISTS group_memberships_admin_update ON school.group_memberships;
CREATE POLICY group_memberships_admin_update ON school.group_memberships
  FOR UPDATE TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND status IN ('active', 'paused')
  )
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND status IN ('active', 'paused', 'completed', 'cancelled')
  );

GRANT INSERT ON school.group_memberships TO school_runtime;
GRANT UPDATE (status, starts_on, ends_on, cancelled_at)
  ON school.group_memberships TO school_runtime;

-- Read-only candidate projection. No cross-currency aggregation and no assumed currency.
-- Provisional sign convention: charge/refund increase amount due; payment/credit reduce it.
-- Reversal negates the original known movement. Adjustment direction is undefined and excluded.
CREATE OR REPLACE VIEW school.membership_ledger_projection
WITH (security_invoker = true) AS
SELECT
  entry.membership_id,
  entry.pupil_id,
  entry.currency,
  count(*)::integer AS entry_count,
  COALESCE(sum(CASE WHEN entry.entry_type = 'charge' THEN entry.amount_minor ELSE 0 END), 0)::bigint AS charges_minor,
  COALESCE(sum(CASE WHEN entry.entry_type = 'payment' THEN entry.amount_minor ELSE 0 END), 0)::bigint AS payments_minor,
  COALESCE(sum(CASE WHEN entry.entry_type = 'credit' THEN entry.amount_minor ELSE 0 END), 0)::bigint AS credits_minor,
  COALESCE(sum(CASE WHEN entry.entry_type = 'refund' THEN entry.amount_minor ELSE 0 END), 0)::bigint AS refunds_minor,
  COALESCE(sum(CASE WHEN entry.entry_type = 'adjustment' THEN entry.amount_minor ELSE 0 END), 0)::bigint AS adjustments_minor,
  COALESCE(sum(CASE
    WHEN entry.entry_type = 'reversal' AND original.entry_type = 'charge' THEN -entry.amount_minor
    WHEN entry.entry_type = 'reversal' AND original.entry_type IN ('payment', 'credit') THEN entry.amount_minor
    WHEN entry.entry_type = 'reversal' AND original.entry_type = 'refund' THEN -entry.amount_minor
    ELSE 0
  END), 0)::bigint AS reversal_effect_minor,
  COALESCE(sum(CASE
    WHEN entry.entry_type = 'adjustment'
      OR (entry.entry_type = 'reversal' AND original.entry_type = 'adjustment')
    THEN entry.amount_minor ELSE 0
  END), 0)::bigint AS unclassified_adjustments_minor,
  count(*) FILTER (
    WHERE entry.entry_type = 'adjustment'
       OR (entry.entry_type = 'reversal' AND original.entry_type = 'adjustment')
  )::integer AS unclassified_adjustment_count,
  (
    COALESCE(sum(CASE WHEN entry.entry_type IN ('charge', 'refund') THEN entry.amount_minor ELSE 0 END), 0)
    - COALESCE(sum(CASE WHEN entry.entry_type IN ('payment', 'credit') THEN entry.amount_minor ELSE 0 END), 0)
    + COALESCE(sum(CASE
        WHEN entry.entry_type = 'reversal' AND original.entry_type = 'charge' THEN -entry.amount_minor
        WHEN entry.entry_type = 'reversal' AND original.entry_type IN ('payment', 'credit') THEN entry.amount_minor
        WHEN entry.entry_type = 'reversal' AND original.entry_type = 'refund' THEN -entry.amount_minor
        ELSE 0
      END), 0)
  )::bigint AS candidate_balance_minor,
  'PROVISIONAL_SIGN_RULES'::text AS balance_basis,
  bool_or(
    entry.entry_type = 'adjustment'
    OR (entry.entry_type = 'reversal' AND original.entry_type = 'adjustment')
  ) AS needs_review
FROM school.membership_ledger_entries entry
LEFT JOIN school.membership_ledger_entries original
  ON original.ledger_entry_id = entry.reverses_entry_id
GROUP BY entry.membership_id, entry.pupil_id, entry.currency;

GRANT SELECT ON school.membership_ledger_projection TO school_runtime;

COMMENT ON VIEW school.membership_ledger_projection IS
  'Provisional per-membership/per-currency candidate balance. Adjustment sign is unclassified; never treat as a confirmed amount due until owner approves accounting semantics.';
