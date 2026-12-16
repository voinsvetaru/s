-- Pass 18: enforce field-level privacy for membership history and ledger reads.
-- Row scope remains RLS-controlled; sensitive metadata is available only through
-- SECURITY DEFINER functions that explicitly verify the current school identity.

-- The runtime may read the safe event timeline fields, but not internal audit metadata.
REVOKE SELECT ON school.membership_lifecycle_events FROM school_runtime;
GRANT SELECT (
  membership_event_id, membership_id, event_type, old_status, new_status,
  old_starts_on, new_starts_on, old_ends_on, new_ends_on, effective_on,
  related_membership_id, created_at
) ON school.membership_lifecycle_events TO school_runtime;

CREATE OR REPLACE FUNCTION school.get_membership_lifecycle_events(p_membership_id uuid)
RETURNS TABLE (
  membership_event_id uuid,
  membership_id uuid,
  event_type text,
  old_status text,
  new_status text,
  old_starts_on date,
  new_starts_on date,
  old_ends_on date,
  new_ends_on date,
  effective_on date,
  related_membership_id uuid,
  created_at timestamptz,
  reason varchar(240),
  actor_user_id text,
  request_id text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $fn$
  SELECT
    e.membership_event_id, e.membership_id, e.event_type,
    e.old_status, e.new_status, e.old_starts_on, e.new_starts_on,
    e.old_ends_on, e.new_ends_on, e.effective_on, e.related_membership_id,
    e.created_at,
    CASE WHEN school.has_school_role(ARRAY['owner', 'admin']::text[]) THEN e.reason ELSE NULL END,
    CASE WHEN school.has_school_role(ARRAY['owner', 'admin']::text[]) THEN e.actor_user_id ELSE NULL END,
    CASE WHEN school.has_school_role(ARRAY['owner', 'admin']::text[]) THEN e.request_id ELSE NULL END
  FROM school.membership_lifecycle_events e
  WHERE e.membership_id = p_membership_id
    AND (
      school.has_school_role(ARRAY['owner', 'admin']::text[])
      OR EXISTS (
        SELECT 1
        FROM school.group_memberships gm
        JOIN school.family_pupils fp ON fp.pupil_id = gm.pupil_id AND fp.revoked_at IS NULL
        JOIN school.family_guardians fg ON fg.family_id = fp.family_id
          AND fg.guardian_user_id = NULLIF(current_setting('app.user_id', true), '')
          AND fg.revoked_at IS NULL
        WHERE gm.group_membership_id = e.membership_id
      )
      OR EXISTS (
        SELECT 1
        FROM school.group_memberships gm
        JOIN school.student_identity_links sil ON sil.pupil_id = gm.pupil_id
        WHERE gm.group_membership_id = e.membership_id
          AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
          AND sil.revoked_at IS NULL
      )
    )
  ORDER BY e.created_at DESC;
$fn$;

REVOKE ALL ON FUNCTION school.get_membership_lifecycle_events(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.get_membership_lifecycle_events(uuid) TO school_runtime;

-- Runtime row-level access to ledger remains limited to linked family/student rows,
-- and the allowed columns deliberately exclude external references, idempotency keys,
-- descriptions and creator identity.
REVOKE SELECT ON school.membership_ledger_entries FROM school_runtime;
GRANT SELECT (
  ledger_entry_id, membership_id, pupil_id, entry_type, amount_minor,
  currency, effective_at, reverses_entry_id, created_at
) ON school.membership_ledger_entries TO school_runtime;

-- SECURITY DEFINER lookups are the only route for administrators to read internal
-- ledger metadata. The function re-checks the current identity's school role.
DROP POLICY IF EXISTS operator_manage_membership_ledger_entries ON school.membership_ledger_entries;
CREATE POLICY operator_manage_membership_ledger_entries ON school.membership_ledger_entries
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION school.admin_membership_ledger_lookup(
  p_entry_id uuid DEFAULT NULL,
  p_idempotency_key uuid DEFAULT NULL,
  p_reverses_entry_id uuid DEFAULT NULL
)
RETURNS SETOF school.membership_ledger_entries
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $fn$
  SELECT entry.*
  FROM school.membership_ledger_entries entry
  WHERE school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND (
      (p_entry_id IS NOT NULL AND entry.ledger_entry_id = p_entry_id)
      OR (p_idempotency_key IS NOT NULL AND entry.idempotency_key = p_idempotency_key)
      OR (p_reverses_entry_id IS NOT NULL AND entry.reverses_entry_id = p_reverses_entry_id)
    );
$fn$;

REVOKE ALL ON FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid) TO school_runtime;

COMMENT ON FUNCTION school.get_membership_lifecycle_events(uuid) IS
  'Returns a caller-scoped membership timeline. Internal reason, actor and request identifiers are NULL for parents/students; trainers and unrelated users receive no rows.';
COMMENT ON FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid) IS
  'Administrator-only ledger lookup for internal idempotency and audit metadata; checks owner/admin role using the transaction identity.';

-- The reversal trigger must read its source row under the migration-owner policy,
-- because school_runtime no longer has broad table SELECT privileges.
ALTER FUNCTION school.enforce_membership_ledger_reversal_integrity() SECURITY DEFINER;
