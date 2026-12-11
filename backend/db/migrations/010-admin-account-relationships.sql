-- Narrow validation and INSERT grants for linking already-provisioned school accounts.
-- The function returns only a boolean; runtime never receives the role catalogue.
CREATE OR REPLACE FUNCTION school.can_assign_active_school_role(
  target_user_id text,
  expected_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, school
AS $$
  SELECT
    expected_role = ANY(ARRAY['parent', 'trainer', 'student']::text[])
    AND EXISTS (
      SELECT 1
        FROM school.user_role_assignments actor
       WHERE actor.user_id = NULLIF(current_setting('app.user_id', true), '')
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
$$;

REVOKE ALL ON FUNCTION school.can_assign_active_school_role(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.can_assign_active_school_role(text, text) TO school_runtime;

DROP POLICY IF EXISTS school_admin_insert_family_guardians ON school.family_guardians;
CREATE POLICY school_admin_insert_family_guardians ON school.family_guardians
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND school.can_assign_active_school_role(guardian_user_id, 'parent')
  );

DROP POLICY IF EXISTS school_admin_insert_group_trainer_assignments ON school.group_trainer_assignments;
CREATE POLICY school_admin_insert_group_trainer_assignments ON school.group_trainer_assignments
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND school.can_assign_active_school_role(trainer_user_id, 'trainer')
  );

DROP POLICY IF EXISTS school_admin_insert_student_identity_links ON school.student_identity_links;
CREATE POLICY school_admin_insert_student_identity_links ON school.student_identity_links
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    AND school.can_assign_active_school_role(user_id, 'student')
  );

CREATE UNIQUE INDEX IF NOT EXISTS family_guardians_active_unique_idx
  ON school.family_guardians (family_id, guardian_user_id)
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS group_trainer_assignments_active_unique_idx
  ON school.group_trainer_assignments (group_id, trainer_user_id)
  WHERE revoked_at IS NULL;

GRANT INSERT (family_id, guardian_user_id, relationship_label)
  ON school.family_guardians TO school_runtime;
GRANT INSERT (group_id, trainer_user_id)
  ON school.group_trainer_assignments TO school_runtime;
GRANT INSERT (user_id, pupil_id)
  ON school.student_identity_links TO school_runtime;
