-- One student login represents one active pupil identity.
-- Re-linking after revocation remains possible.
CREATE UNIQUE INDEX IF NOT EXISTS student_identity_links_active_user_unique_idx
  ON school.student_identity_links (user_id)
  WHERE revoked_at IS NULL;
