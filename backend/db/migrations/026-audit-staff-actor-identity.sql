-- Pass 73: bind staff audit attribution to the verified transaction identity.
-- Public lead audit inserts remain governed by the separate audit_public_insert policy.
DROP POLICY IF EXISTS audit_staff_insert ON school.audit_events;
CREATE POLICY audit_staff_insert ON school.audit_events
  FOR INSERT TO school_runtime
  WITH CHECK (
    actor_user_id = school.current_user_id()
    AND EXISTS (
      SELECT 1 FROM school.user_role_assignments r
      WHERE r.user_id = school.current_user_id()
        AND r.role IN ('owner', 'admin')
        AND r.scope_type = 'school'
        AND r.revoked_at IS NULL
    )
  );
