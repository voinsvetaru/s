-- Pass 20: replace caller-writable app.user_id with a transaction-bound HMAC assertion.
-- The key is provisioned out-of-band; no secret is stored in this migration or repository.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

CREATE TABLE school.identity_context_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE school.identity_context_key OWNER TO school_owner;
REVOKE ALL ON TABLE school.identity_context_key FROM PUBLIC;
REVOKE ALL ON TABLE school.identity_context_key FROM school_runtime;

CREATE OR REPLACE FUNCTION school.current_user_id()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $fn$
DECLARE
  v_user_b64 text;
  v_xid text;
  v_issued text;
  v_nonce text;
  v_request text;
  v_signature text;
  v_key bytea;
  v_payload text;
  v_expected bytea;
  v_user text;
  v_now bigint;
  v_padding integer;
BEGIN
  -- SECURITY DEFINER changes current_user; session_user remains the login role.
  IF session_user <> 'school_runtime' THEN
    RAISE LOG 'Pass20 identity validator rejected login role';
    RETURN NULL;
  END IF;

  v_user_b64 := current_setting('app.identity_user_b64', true);
  v_xid := current_setting('app.identity_xid', true);
  v_issued := current_setting('app.identity_issued_at', true);
  v_nonce := current_setting('app.identity_nonce', true);
  v_request := current_setting('app.identity_request_id', true);
  v_signature := current_setting('app.identity_signature', true);

  IF v_user_b64 IS NULL OR v_user_b64 !~ '^[A-Za-z0-9_-]{1,512}$'
     OR v_xid IS NULL OR v_xid !~ '^[0-9]{1,20}$'
     OR v_issued IS NULL OR v_issued !~ '^[0-9]{10}$'
     OR v_nonce IS NULL OR v_nonce !~ '^[A-Za-z0-9_-]{22}$'
     OR v_request IS NULL OR v_request !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR v_signature IS NULL OR v_signature !~ '^[0-9a-f]{64}$' THEN
    RAISE LOG 'Pass20 identity validator rejected assertion format';
    RETURN NULL;
  END IF;

  IF v_xid <> pg_current_xact_id()::text THEN
    RAISE LOG 'Pass20 identity validator rejected transaction binding';
    RETURN NULL;
  END IF;

  v_now := floor(extract(epoch FROM clock_timestamp()))::bigint;
  IF v_issued::bigint > v_now + 30 OR v_issued::bigint < v_now - 120 THEN
    RAISE LOG 'Pass20 identity validator rejected assertion time';
    RETURN NULL;
  END IF;

  SELECT secret INTO v_key
    FROM school.identity_context_key
   WHERE singleton = true;
  IF v_key IS NULL THEN
    RAISE LOG 'Pass20 identity validator could not load verification key';
    RETURN NULL;
  END IF;

  v_payload := 'v1|' || v_user_b64 || '|' || v_xid || '|' || v_issued ||
               '|' || v_nonce || '|' || v_request;
  v_expected := public.hmac(convert_to(v_payload, 'UTF8'), v_key, 'sha256');
  IF v_expected IS DISTINCT FROM decode(v_signature, 'hex') THEN
    RAISE LOG 'Pass20 identity validator rejected HMAC';
    RETURN NULL;
  END IF;

  v_padding := (4 - (length(v_user_b64) % 4)) % 4;
  v_user := convert_from(
    decode(translate(v_user_b64, '-_', '+/') || repeat('=', v_padding), 'base64'),
    'UTF8'
  );
  IF v_user = '' THEN
    RAISE LOG 'Pass20 identity validator rejected empty principal';
    RETURN NULL;
  END IF;
  RETURN v_user;
EXCEPTION WHEN OTHERS THEN
  -- Temporary diagnostic reason only; no assertion data or secrets are logged.
  RAISE LOG 'Pass20 identity validator caught exception SQLSTATE %', SQLSTATE;
  RETURN NULL;
END;
$fn$;

ALTER FUNCTION school.current_user_id() OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.current_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.current_user_id() TO school_runtime;

-- Replace identity reads in all existing RLS policies while preserving policy
-- name, table, command, mode, roles, USING and WITH CHECK expressions.
DO $rewrite_policies$
DECLARE
  p record;
  v_using text;
  v_check text;
  v_roles text;
  v_command text;
  v_mode text;
  v_suffix text;
BEGIN
  FOR p IN
    SELECT pol.oid, pol.polname, pol.polrelid, pol.polcmd, pol.polpermissive, pol.polroles,
           pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
      FROM pg_policy pol
     WHERE coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%app.user_id%'
        OR coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') LIKE '%app.user_id%'
  LOOP
    v_using := p.using_expr;
    v_check := p.check_expr;

    IF v_using IS NOT NULL THEN
      v_using := replace(v_using, 'current_setting(''app.user_id''::text, true)', 'school.current_user_id()');
      v_using := replace(v_using, 'current_setting(''app.user_id'', true)', 'school.current_user_id()');
    END IF;
    IF v_check IS NOT NULL THEN
      v_check := replace(v_check, 'current_setting(''app.user_id''::text, true)', 'school.current_user_id()');
      v_check := replace(v_check, 'current_setting(''app.user_id'', true)', 'school.current_user_id()');
    END IF;

    IF coalesce(v_using, '') LIKE '%app.user_id%'
       OR coalesce(v_check, '') LIKE '%app.user_id%' THEN
      RAISE EXCEPTION 'Could not safely rewrite policy %.%', p.polrelid::regclass, p.polname;
    END IF;

    SELECT string_agg(
             CASE WHEN role_oid = 0 THEN 'PUBLIC'
                  ELSE quote_ident(pg_get_userbyid(role_oid)) END,
             ', ' ORDER BY role_oid
           )
      INTO v_roles
      FROM unnest(p.polroles) AS roles(role_oid);

    v_command := CASE p.polcmd
      WHEN 'r' THEN 'SELECT'
      WHEN 'a' THEN 'INSERT'
      WHEN 'w' THEN 'UPDATE'
      WHEN 'd' THEN 'DELETE'
      ELSE 'ALL'
    END;
    v_mode := CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END;

    EXECUTE format('DROP POLICY %I ON %s', p.polname, p.polrelid::regclass);
    v_suffix := '';
    IF v_using IS NOT NULL THEN
      v_suffix := v_suffix || ' USING (' || v_using || ')';
    END IF;
    IF v_check IS NOT NULL THEN
      v_suffix := v_suffix || ' WITH CHECK (' || v_check || ')';
    END IF;
    EXECUTE format(
      'CREATE POLICY %I ON %s AS %s FOR %s TO %s%s',
      p.polname, p.polrelid::regclass, v_mode, v_command, coalesce(v_roles, 'PUBLIC'), v_suffix
    );
  END LOOP;
END;
$rewrite_policies$;

-- Identity helper used by the policies above.
CREATE OR REPLACE FUNCTION school.has_school_role(role_names text[])
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, school, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM school.user_role_assignments ura
     WHERE ura.user_id = school.current_user_id()
       AND ura.scope_type = 'school'
       AND ura.revoked_at IS NULL
       AND ura.role = ANY(role_names)
  );
$$;
ALTER FUNCTION school.has_school_role(text[]) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.has_school_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.has_school_role(text[]) TO school_runtime, school_owner;

-- Role-assignment authorization is another identity-sensitive SECURITY DEFINER path.
CREATE OR REPLACE FUNCTION school.can_assign_active_school_role(
  target_user_id text,
  expected_role text
)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $fn$
  SELECT
    expected_role = ANY(ARRAY['parent', 'trainer', 'student']::text[])
    AND EXISTS (
      SELECT 1
        FROM school.user_role_assignments actor
       WHERE actor.user_id = school.current_user_id()
         AND actor.scope_type = 'school'
         AND actor.revoked_at IS NULL
         AND actor.role IN ('owner', 'admin')
    )
    AND EXISTS (
      SELECT 1
        FROM school.user_role_assignments target
       WHERE target.user_id = target_user_id
         AND target.scope_type = 'school'
         AND target.revoked_at IS NULL
         AND target.role = expected_role
    );
$fn$;
ALTER FUNCTION school.can_assign_active_school_role(text, text) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.can_assign_active_school_role(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.can_assign_active_school_role(text, text) TO school_runtime;

-- Invitation acceptance must compare the authenticated principal to the signed identity.
CREATE OR REPLACE FUNCTION school.accept_user_invitation(
  p_token_hash text,
  p_user_id text,
  p_email text,
  p_request_id text
)
RETURNS TABLE (invitation_id uuid, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $$
DECLARE
  v_inv school.user_invitations%ROWTYPE;
BEGIN
  IF p_user_id IS DISTINCT FROM school.current_user_id() THEN
    RAISE EXCEPTION 'invitation identity mismatch' USING ERRCODE = '42501';
  END IF;

  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv
    FROM school.user_invitations ui
   WHERE ui.token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND
     OR v_inv.accepted_at IS NOT NULL
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
    FROM auth."user" u
   WHERE u.id = p_user_id
     AND lower(u.email) = lower(v_inv.email)
     AND lower(u.email) = lower(p_email)
     AND COALESCE(u.banned, false) = false
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation account mismatch' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
    FROM auth."user" creator
   WHERE creator.id = v_inv.created_by_user_id
     AND COALESCE(creator.banned, false) = false
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation creator is no longer authorized' USING ERRCODE = '42501';
  END IF;

  IF v_inv.role IN ('owner', 'admin') THEN
    PERFORM 1 FROM school.user_role_assignments creator_role
     WHERE creator_role.user_id = v_inv.created_by_user_id
       AND creator_role.scope_type = 'school'
       AND creator_role.role = 'owner'
       AND creator_role.revoked_at IS NULL
     FOR SHARE;
  ELSE
    PERFORM 1 FROM school.user_role_assignments creator_role
     WHERE creator_role.user_id = v_inv.created_by_user_id
       AND creator_role.scope_type = 'school'
       AND creator_role.role IN ('owner', 'admin')
       AND creator_role.revoked_at IS NULL
     FOR SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation creator is no longer authorized' USING ERRCODE = '42501';
  END IF;

  IF v_inv.target_type = 'family' THEN
    PERFORM 1 FROM school.families WHERE family_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'group' THEN
    PERFORM 1 FROM school.training_groups WHERE group_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'pupil' THEN
    PERFORM 1 FROM school.pupils WHERE pupil_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  END IF;

  INSERT INTO school.user_role_assignments
    (user_id, role, scope_type, scope_id, granted_by)
  VALUES (p_user_id, v_inv.role, 'school', NULL, v_inv.created_by_user_id);

  IF v_inv.target_type = 'family' THEN
    INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label)
    VALUES (v_inv.target_id, p_user_id, 'guardian');
  ELSIF v_inv.target_type = 'group' THEN
    INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id)
    VALUES (v_inv.target_id, p_user_id);
  ELSIF v_inv.target_type = 'pupil' THEN
    INSERT INTO school.student_identity_links (user_id, pupil_id)
    VALUES (p_user_id, v_inv.target_id);
  END IF;

  UPDATE school.user_invitations
     SET accepted_at = now(), accepted_by_user_id = p_user_id
   WHERE school.user_invitations.invitation_id = v_inv.invitation_id;

  INSERT INTO school.audit_events
    (actor_user_id, action, resource_type, resource_id, request_id, outcome)
  VALUES (p_user_id, 'school.invitation.accepted', 'user_invitation', v_inv.invitation_id, p_request_id, 'success');

  RETURN QUERY SELECT v_inv.invitation_id, v_inv.role;
END;
$$;
ALTER FUNCTION school.accept_user_invitation(text, text, text, text) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.accept_user_invitation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.accept_user_invitation(text, text, text, text) TO school_runtime;

-- The parent/student lifecycle projection also consumes the verified identity.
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
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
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
          AND fg.guardian_user_id = school.current_user_id()
          AND fg.revoked_at IS NULL
        WHERE gm.group_membership_id = e.membership_id
      )
      OR EXISTS (
        SELECT 1
        FROM school.group_memberships gm
        JOIN school.student_identity_links sil ON sil.pupil_id = gm.pupil_id
        WHERE gm.group_membership_id = e.membership_id
          AND sil.user_id = school.current_user_id()
          AND sil.revoked_at IS NULL
      )
    )
  ORDER BY e.created_at DESC;
$fn$;
ALTER FUNCTION school.get_membership_lifecycle_events(uuid) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.get_membership_lifecycle_events(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.get_membership_lifecycle_events(uuid) TO school_runtime;

-- Identity checks are time-sensitive; callers must not be planner-cached as STABLE.
ALTER FUNCTION school.active_membership_targets(uuid, uuid) VOLATILE;
ALTER FUNCTION school.has_active_auth_email(text) VOLATILE;
ALTER FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid) VOLATILE;

-- Fail migration if any live policy still trusts the raw GUC.
DO $assert_policy_rewrite$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT pol.polname, pol.polrelid,
           pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
      FROM pg_policy pol
  LOOP
    IF coalesce(p.using_expr, '') LIKE '%app.user_id%'
       OR coalesce(p.check_expr, '') LIKE '%app.user_id%' THEN
      RAISE EXCEPTION 'Unconverted raw app.user_id policy remains: %.%', p.polrelid::regclass, p.polname;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1
      FROM pg_proc fp
      JOIN pg_namespace n ON n.oid = fp.pronamespace
     WHERE n.nspname = 'school'
       AND position('current_setting(''app.user_id''' in fp.prosrc) > 0
  ) THEN
    RAISE EXCEPTION 'A school function still reads raw app.user_id';
  END IF;
END;
$assert_policy_rewrite$;

COMMENT ON FUNCTION school.current_user_id() IS
  'Returns the authenticated user only for a valid HMAC assertion bound to this PostgreSQL transaction; otherwise NULL.';
 THEN
    RAISE LOG 'Pass20 identity validator rejected assertion format';
    RETURN NULL;
  END IF;

  IF v_xid <> pg_current_xact_id()::text THEN
    RETURN NULL;
  END IF;

  v_now := floor(extract(epoch FROM clock_timestamp()))::bigint;
  IF v_issued::bigint > v_now + 30 OR v_issued::bigint < v_now - 120 THEN
    RETURN NULL;
  END IF;

  SELECT secret INTO v_key
    FROM school.identity_context_key
   WHERE singleton = true;
  IF v_key IS NULL THEN
    RETURN NULL;
  END IF;

  v_payload := 'v1|' || v_user_b64 || '|' || v_xid || '|' || v_issued ||
               '|' || v_nonce || '|' || v_request;
  v_expected := public.hmac(convert_to(v_payload, 'UTF8'), v_key, 'sha256');
  IF v_expected IS DISTINCT FROM decode(v_signature, 'hex') THEN
    RETURN NULL;
  END IF;

  v_padding := (4 - (length(v_user_b64) % 4)) % 4;
  v_user := convert_from(
    decode(translate(v_user_b64, '-_', '+/') || repeat('=', v_padding), 'base64'),
    'UTF8'
  );
  IF v_user = '' THEN
    RETURN NULL;
  END IF;
  RETURN v_user;
EXCEPTION WHEN OTHERS THEN
  -- Malformed or unverifiable context always fails closed.
  RETURN NULL;
END;
$fn$;

ALTER FUNCTION school.current_user_id() OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.current_user_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.current_user_id() TO school_runtime;

-- Replace identity reads in all existing RLS policies while preserving policy
-- name, table, command, mode, roles, USING and WITH CHECK expressions.
DO $rewrite_policies$
DECLARE
  p record;
  v_using text;
  v_check text;
  v_roles text;
  v_command text;
  v_mode text;
  v_suffix text;
BEGIN
  FOR p IN
    SELECT pol.oid, pol.polname, pol.polrelid, pol.polcmd, pol.polpermissive, pol.polroles,
           pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
      FROM pg_policy pol
     WHERE coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%app.user_id%'
        OR coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') LIKE '%app.user_id%'
  LOOP
    v_using := p.using_expr;
    v_check := p.check_expr;

    IF v_using IS NOT NULL THEN
      v_using := replace(v_using, 'current_setting(''app.user_id''::text, true)', 'school.current_user_id()');
      v_using := replace(v_using, 'current_setting(''app.user_id'', true)', 'school.current_user_id()');
    END IF;
    IF v_check IS NOT NULL THEN
      v_check := replace(v_check, 'current_setting(''app.user_id''::text, true)', 'school.current_user_id()');
      v_check := replace(v_check, 'current_setting(''app.user_id'', true)', 'school.current_user_id()');
    END IF;

    IF coalesce(v_using, '') LIKE '%app.user_id%'
       OR coalesce(v_check, '') LIKE '%app.user_id%' THEN
      RAISE EXCEPTION 'Could not safely rewrite policy %.%', p.polrelid::regclass, p.polname;
    END IF;

    SELECT string_agg(
             CASE WHEN role_oid = 0 THEN 'PUBLIC'
                  ELSE quote_ident(pg_get_userbyid(role_oid)) END,
             ', ' ORDER BY role_oid
           )
      INTO v_roles
      FROM unnest(p.polroles) AS roles(role_oid);

    v_command := CASE p.polcmd
      WHEN 'r' THEN 'SELECT'
      WHEN 'a' THEN 'INSERT'
      WHEN 'w' THEN 'UPDATE'
      WHEN 'd' THEN 'DELETE'
      ELSE 'ALL'
    END;
    v_mode := CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END;

    EXECUTE format('DROP POLICY %I ON %s', p.polname, p.polrelid::regclass);
    v_suffix := '';
    IF v_using IS NOT NULL THEN
      v_suffix := v_suffix || ' USING (' || v_using || ')';
    END IF;
    IF v_check IS NOT NULL THEN
      v_suffix := v_suffix || ' WITH CHECK (' || v_check || ')';
    END IF;
    EXECUTE format(
      'CREATE POLICY %I ON %s AS %s FOR %s TO %s%s',
      p.polname, p.polrelid::regclass, v_mode, v_command, coalesce(v_roles, 'PUBLIC'), v_suffix
    );
  END LOOP;
END;
$rewrite_policies$;

-- Identity helper used by the policies above.
CREATE OR REPLACE FUNCTION school.has_school_role(role_names text[])
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog, school, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM school.user_role_assignments ura
     WHERE ura.user_id = school.current_user_id()
       AND ura.scope_type = 'school'
       AND ura.revoked_at IS NULL
       AND ura.role = ANY(role_names)
  );
$$;
ALTER FUNCTION school.has_school_role(text[]) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.has_school_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.has_school_role(text[]) TO school_runtime, school_owner;

-- Role-assignment authorization is another identity-sensitive SECURITY DEFINER path.
CREATE OR REPLACE FUNCTION school.can_assign_active_school_role(
  target_user_id text,
  expected_role text
)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $fn$
  SELECT
    expected_role = ANY(ARRAY['parent', 'trainer', 'student']::text[])
    AND EXISTS (
      SELECT 1
        FROM school.user_role_assignments actor
       WHERE actor.user_id = school.current_user_id()
         AND actor.scope_type = 'school'
         AND actor.revoked_at IS NULL
         AND actor.role IN ('owner', 'admin')
    )
    AND EXISTS (
      SELECT 1
        FROM school.user_role_assignments target
       WHERE target.user_id = target_user_id
         AND target.scope_type = 'school'
         AND target.revoked_at IS NULL
         AND target.role = expected_role
    );
$fn$;
ALTER FUNCTION school.can_assign_active_school_role(text, text) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.can_assign_active_school_role(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.can_assign_active_school_role(text, text) TO school_runtime;

-- Invitation acceptance must compare the authenticated principal to the signed identity.
CREATE OR REPLACE FUNCTION school.accept_user_invitation(
  p_token_hash text,
  p_user_id text,
  p_email text,
  p_request_id text
)
RETURNS TABLE (invitation_id uuid, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
AS $$
DECLARE
  v_inv school.user_invitations%ROWTYPE;
BEGIN
  IF p_user_id IS DISTINCT FROM school.current_user_id() THEN
    RAISE EXCEPTION 'invitation identity mismatch' USING ERRCODE = '42501';
  END IF;

  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv
    FROM school.user_invitations ui
   WHERE ui.token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND
     OR v_inv.accepted_at IS NOT NULL
     OR v_inv.revoked_at IS NOT NULL
     OR v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
    FROM auth."user" u
   WHERE u.id = p_user_id
     AND lower(u.email) = lower(v_inv.email)
     AND lower(u.email) = lower(p_email)
     AND COALESCE(u.banned, false) = false
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation account mismatch' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
    FROM auth."user" creator
   WHERE creator.id = v_inv.created_by_user_id
     AND COALESCE(creator.banned, false) = false
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation creator is no longer authorized' USING ERRCODE = '42501';
  END IF;

  IF v_inv.role IN ('owner', 'admin') THEN
    PERFORM 1 FROM school.user_role_assignments creator_role
     WHERE creator_role.user_id = v_inv.created_by_user_id
       AND creator_role.scope_type = 'school'
       AND creator_role.role = 'owner'
       AND creator_role.revoked_at IS NULL
     FOR SHARE;
  ELSE
    PERFORM 1 FROM school.user_role_assignments creator_role
     WHERE creator_role.user_id = v_inv.created_by_user_id
       AND creator_role.scope_type = 'school'
       AND creator_role.role IN ('owner', 'admin')
       AND creator_role.revoked_at IS NULL
     FOR SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation creator is no longer authorized' USING ERRCODE = '42501';
  END IF;

  IF v_inv.target_type = 'family' THEN
    PERFORM 1 FROM school.families WHERE family_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'group' THEN
    PERFORM 1 FROM school.training_groups WHERE group_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'pupil' THEN
    PERFORM 1 FROM school.pupils WHERE pupil_id = v_inv.target_id AND status = 'active' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  END IF;

  INSERT INTO school.user_role_assignments
    (user_id, role, scope_type, scope_id, granted_by)
  VALUES (p_user_id, v_inv.role, 'school', NULL, v_inv.created_by_user_id);

  IF v_inv.target_type = 'family' THEN
    INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label)
    VALUES (v_inv.target_id, p_user_id, 'guardian');
  ELSIF v_inv.target_type = 'group' THEN
    INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id)
    VALUES (v_inv.target_id, p_user_id);
  ELSIF v_inv.target_type = 'pupil' THEN
    INSERT INTO school.student_identity_links (user_id, pupil_id)
    VALUES (p_user_id, v_inv.target_id);
  END IF;

  UPDATE school.user_invitations
     SET accepted_at = now(), accepted_by_user_id = p_user_id
   WHERE school.user_invitations.invitation_id = v_inv.invitation_id;

  INSERT INTO school.audit_events
    (actor_user_id, action, resource_type, resource_id, request_id, outcome)
  VALUES (p_user_id, 'school.invitation.accepted', 'user_invitation', v_inv.invitation_id, p_request_id, 'success');

  RETURN QUERY SELECT v_inv.invitation_id, v_inv.role;
END;
$$;
ALTER FUNCTION school.accept_user_invitation(text, text, text, text) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.accept_user_invitation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.accept_user_invitation(text, text, text, text) TO school_runtime;

-- The parent/student lifecycle projection also consumes the verified identity.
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
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, school, pg_temp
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
          AND fg.guardian_user_id = school.current_user_id()
          AND fg.revoked_at IS NULL
        WHERE gm.group_membership_id = e.membership_id
      )
      OR EXISTS (
        SELECT 1
        FROM school.group_memberships gm
        JOIN school.student_identity_links sil ON sil.pupil_id = gm.pupil_id
        WHERE gm.group_membership_id = e.membership_id
          AND sil.user_id = school.current_user_id()
          AND sil.revoked_at IS NULL
      )
    )
  ORDER BY e.created_at DESC;
$fn$;
ALTER FUNCTION school.get_membership_lifecycle_events(uuid) OWNER TO school_owner;
REVOKE ALL ON FUNCTION school.get_membership_lifecycle_events(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.get_membership_lifecycle_events(uuid) TO school_runtime;

-- Identity checks are time-sensitive; callers must not be planner-cached as STABLE.
ALTER FUNCTION school.active_membership_targets(uuid, uuid) VOLATILE;
ALTER FUNCTION school.has_active_auth_email(text) VOLATILE;
ALTER FUNCTION school.admin_membership_ledger_lookup(uuid, uuid, uuid) VOLATILE;

-- Fail migration if any live policy still trusts the raw GUC.
DO $assert_policy_rewrite$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT pol.polname, pol.polrelid,
           pg_get_expr(pol.polqual, pol.polrelid) AS using_expr,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_expr
      FROM pg_policy pol
  LOOP
    IF coalesce(p.using_expr, '') LIKE '%app.user_id%'
       OR coalesce(p.check_expr, '') LIKE '%app.user_id%' THEN
      RAISE EXCEPTION 'Unconverted raw app.user_id policy remains: %.%', p.polrelid::regclass, p.polname;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1
      FROM pg_proc fp
      JOIN pg_namespace n ON n.oid = fp.pronamespace
     WHERE n.nspname = 'school'
       AND position('current_setting(''app.user_id''' in fp.prosrc) > 0
  ) THEN
    RAISE EXCEPTION 'A school function still reads raw app.user_id';
  END IF;
END;
$assert_policy_rewrite$;

COMMENT ON FUNCTION school.current_user_id() IS
  'Returns the authenticated user only for a valid HMAC assertion bound to this PostgreSQL transaction; otherwise NULL.';
