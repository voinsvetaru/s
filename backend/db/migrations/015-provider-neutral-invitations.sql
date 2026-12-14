-- Pass 10 increment 3: provider-neutral invitation tokens.
-- Invitations bind a pre-existing Better Auth account to one school role and relation.
-- No email transport is configured or invoked by this migration/API.

CREATE TABLE IF NOT EXISTS school.user_invitations (
  invitation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(254) NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'trainer', 'parent', 'student')),
  target_type text NOT NULL CHECK (target_type IN ('school', 'family', 'group', 'pupil')),
  target_id uuid,
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by_user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by_user_id text,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (role IN ('owner', 'admin') AND target_type = 'school' AND target_id IS NULL)
    OR (role = 'parent' AND target_type = 'family' AND target_id IS NOT NULL)
    OR (role = 'trainer' AND target_type = 'group' AND target_id IS NOT NULL)
    OR (role = 'student' AND target_type = 'pupil' AND target_id IS NOT NULL)
  ),
  CHECK ((accepted_at IS NULL AND accepted_by_user_id IS NULL)
      OR (accepted_at IS NOT NULL AND accepted_by_user_id IS NOT NULL)),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS user_invitations_email_created_idx
  ON school.user_invitations (lower(email), created_at DESC);
CREATE INDEX IF NOT EXISTS user_invitations_pending_expiry_idx
  ON school.user_invitations (expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE school.user_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.user_invitations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_invitations_staff_read ON school.user_invitations;
CREATE POLICY user_invitations_staff_read ON school.user_invitations
  FOR SELECT TO school_runtime
  USING (school.has_school_role(ARRAY['owner', 'admin']::text[]));

DROP POLICY IF EXISTS user_invitations_staff_insert ON school.user_invitations;
CREATE POLICY user_invitations_staff_insert ON school.user_invitations
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND created_by_user_id = NULLIF(current_setting('app.user_id', true), '')
  );

DROP POLICY IF EXISTS user_invitations_staff_revoke ON school.user_invitations;
CREATE POLICY user_invitations_staff_revoke ON school.user_invitations
  FOR UPDATE TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND accepted_at IS NULL AND revoked_at IS NULL
  )
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND accepted_at IS NULL AND revoked_at IS NOT NULL
  );

DROP POLICY IF EXISTS operator_manage_user_invitations ON school.user_invitations;
CREATE POLICY operator_manage_user_invitations ON school.user_invitations
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION school.has_active_auth_email(p_email text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $fn$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM auth."user" u
     WHERE lower(u.email) = lower(p_email)
       AND COALESCE(u.banned, false) = false
  );
END;
$fn$;

REVOKE ALL ON FUNCTION school.has_active_auth_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.has_active_auth_email(text) TO school_runtime;

-- The acceptance function runs as school_owner under an explicit operator RLS policy.
-- It is callable only by the authenticated school API runtime and binds acceptance
-- to app.user_id, the existing Better Auth account's email, and a one-time token hash.
DROP POLICY IF EXISTS operator_accept_invitation_families ON school.families;
CREATE POLICY operator_accept_invitation_families ON school.families
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS operator_accept_invitation_pupils ON school.pupils;
CREATE POLICY operator_accept_invitation_pupils ON school.pupils
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS operator_accept_invitation_groups ON school.training_groups;
CREATE POLICY operator_accept_invitation_groups ON school.training_groups
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS operator_accept_invitation_family_guardians ON school.family_guardians;
CREATE POLICY operator_accept_invitation_family_guardians ON school.family_guardians
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS operator_accept_invitation_trainer_assignments ON school.group_trainer_assignments;
CREATE POLICY operator_accept_invitation_trainer_assignments ON school.group_trainer_assignments
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS operator_accept_invitation_student_links ON school.student_identity_links;
CREATE POLICY operator_accept_invitation_student_links ON school.student_identity_links
  FOR ALL TO school_owner USING (true) WITH CHECK (true);

GRANT SELECT, INSERT ON school.user_invitations TO school_runtime;
GRANT UPDATE (revoked_at) ON school.user_invitations TO school_runtime;

CREATE OR REPLACE FUNCTION school.accept_user_invitation(
  p_token_hash text,
  p_user_id text,
  p_email text,
  p_request_id text
)
RETURNS TABLE (invitation_id uuid, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $$
DECLARE
  v_inv school.user_invitations%ROWTYPE;
BEGIN
  IF p_user_id IS DISTINCT FROM NULLIF(current_setting('app.user_id', true), '') THEN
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

  -- Lock the recipient account so an email change or ban cannot race acceptance.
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

  -- Lock inviter account and role assignment(s) so revocation/ban serializes with acceptance.
  PERFORM 1
    FROM auth."user" creator
   WHERE creator.id = v_inv.created_by_user_id
     AND COALESCE(creator.banned, false) = false
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation creator is no longer authorized' USING ERRCODE = '42501';
  END IF;

  IF v_inv.role IN ('owner', 'admin') THEN
    PERFORM 1
      FROM school.user_role_assignments creator_role
     WHERE creator_role.user_id = v_inv.created_by_user_id
       AND creator_role.scope_type = 'school'
       AND creator_role.role = 'owner'
       AND creator_role.revoked_at IS NULL
     FOR SHARE;
  ELSE
    PERFORM 1
      FROM school.user_role_assignments creator_role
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
    PERFORM 1 FROM school.families
     WHERE family_id = v_inv.target_id AND status = 'active'
     FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'group' THEN
    PERFORM 1 FROM school.training_groups
     WHERE group_id = v_inv.target_id AND status = 'active'
     FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'invitation target unavailable' USING ERRCODE = '22023'; END IF;
  ELSIF v_inv.target_type = 'pupil' THEN
    PERFORM 1 FROM school.pupils
     WHERE pupil_id = v_inv.target_id AND status = 'active'
     FOR SHARE;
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

REVOKE ALL ON FUNCTION school.accept_user_invitation(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.accept_user_invitation(text, text, text, text) TO school_runtime;
