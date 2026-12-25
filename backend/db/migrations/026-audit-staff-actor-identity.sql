-- Pass 73: bind public and staff audit inserts to their intended transaction context.
-- Public lead audit rows are intentionally unattributed and narrowly scoped.
DROP POLICY IF EXISTS audit_public_insert ON school.audit_events;
CREATE POLICY audit_public_insert ON school.audit_events
  FOR INSERT TO school_runtime
  WITH CHECK (
    actor_user_id IS NULL
    AND current_setting('app.access_mode', true) = 'public_lead'
    AND action = 'lead.created'
    AND resource_type = 'lead'
    AND resource_id IS NOT NULL
    AND outcome = 'success'
  );

-- Bind staff audit attribution to the verified transaction identity.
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
