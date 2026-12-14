-- Pass 19: tighten SECURITY DEFINER execution context and role gates.
-- PostgreSQL implicitly searches pg_temp first when it is not listed. Keep it
-- explicitly last so temporary objects cannot shadow trusted names.

ALTER FUNCTION school.can_assign_active_school_role(text, text)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.has_active_auth_email(text)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.accept_user_invitation(text, text, text, text)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.active_membership_targets(uuid, uuid)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.get_membership_lifecycle_events(uuid)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid)
  SET search_path = pg_catalog, school, pg_temp;
ALTER FUNCTION school.enforce_membership_ledger_reversal_integrity()
  SET search_path = pg_catalog, school, pg_temp;

-- These boolean helpers are executable by the application role, so they must
-- not become general-purpose account/group enumeration endpoints. Their API
-- callers already require an owner/admin role; enforce that again in PostgreSQL.
CREATE OR REPLACE FUNCTION school.has_active_auth_email(p_email text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $fn$
BEGIN
  IF NOT school.has_school_role(ARRAY['owner', 'admin']::text[]) THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM auth."user" u
     WHERE lower(u.email) = lower(p_email)
       AND COALESCE(u.banned, false) = false
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION school.active_membership_targets(p_group_id uuid, p_pupil_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $fn$
  SELECT school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND EXISTS (
      SELECT 1 FROM school.training_groups g
       WHERE g.group_id = p_group_id AND g.status = 'active'
    )
    AND EXISTS (
      SELECT 1 FROM school.pupils p
       WHERE p.pupil_id = p_pupil_id AND p.status = 'active'
    );
$fn$;

REVOKE ALL ON FUNCTION school.has_active_auth_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.has_active_auth_email(text) TO school_runtime;
REVOKE ALL ON FUNCTION school.active_membership_targets(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.active_membership_targets(uuid, uuid) TO school_runtime;

COMMENT ON FUNCTION school.has_active_auth_email(text) IS
  'Owner/admin-only boolean check for an active Better Auth email; non-admin callers receive false.';
COMMENT ON FUNCTION school.active_membership_targets(uuid, uuid) IS
  'Owner/admin-only boolean check for active group and pupil targets; non-admin callers receive false.';
