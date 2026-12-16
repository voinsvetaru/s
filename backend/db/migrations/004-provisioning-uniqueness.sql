-- Prevent duplicate active role and relationship grants while retaining revoked history.
CREATE UNIQUE INDEX IF NOT EXISTS user_role_assignments_active_unique_idx
  ON school.user_role_assignments (user_id, role, scope_type, COALESCE(scope_id, ''))
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS family_guardians_active_unique_idx
  ON school.family_guardians (family_id, guardian_user_id)
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS group_trainer_assignments_active_unique_idx
  ON school.group_trainer_assignments (group_id, trainer_user_id)
  WHERE revoked_at IS NULL;
