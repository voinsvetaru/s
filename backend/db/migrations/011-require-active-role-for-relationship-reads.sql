-- Pass5: a relationship row must not outlive the target account's active school role.
-- Without this guard, revoking a parent/trainer/student role could leave the
-- corresponding relationship row active and continue granting RLS access.

DROP POLICY IF EXISTS family_guardians_read_scope ON school.family_guardians;
CREATE POLICY family_guardians_read_scope ON school.family_guardians
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      guardian_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND revoked_at IS NULL
      AND EXISTS (
        SELECT 1
          FROM school.user_role_assignments ura
         WHERE ura.user_id = family_guardians.guardian_user_id
           AND ura.role = 'parent'
           AND ura.scope_type = 'school'
           AND ura.revoked_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS group_trainer_assignments_read_scope ON school.group_trainer_assignments;
CREATE POLICY group_trainer_assignments_read_scope ON school.group_trainer_assignments
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND revoked_at IS NULL
      AND EXISTS (
        SELECT 1
          FROM school.user_role_assignments ura
         WHERE ura.user_id = group_trainer_assignments.trainer_user_id
           AND ura.role = 'trainer'
           AND ura.scope_type = 'school'
           AND ura.revoked_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS student_identity_links_read_scope ON school.student_identity_links;
CREATE POLICY student_identity_links_read_scope ON school.student_identity_links
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      user_id = NULLIF(current_setting('app.user_id', true), '')
      AND revoked_at IS NULL
      AND EXISTS (
        SELECT 1
          FROM school.user_role_assignments ura
         WHERE ura.user_id = student_identity_links.user_id
           AND ura.role = 'student'
           AND ura.scope_type = 'school'
           AND ura.revoked_at IS NULL
      )
    )
  );
