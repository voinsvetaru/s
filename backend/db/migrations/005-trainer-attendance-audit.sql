-- Allow a trainer to append an audit event only for an attendance row
-- that remains visible under the trainer's assigned group RLS scope.
DROP POLICY IF EXISTS audit_trainer_insert ON school.audit_events;
CREATE POLICY audit_trainer_insert ON school.audit_events
  FOR INSERT TO school_runtime
  WITH CHECK (
    actor_user_id = NULLIF(current_setting('app.user_id', true), '')
    AND action = 'attendance.updated'
    AND resource_type = 'attendance'
    AND EXISTS (
      SELECT 1
        FROM school.attendance_records ar
        JOIN school.group_sessions gs ON gs.session_id = ar.session_id
        JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
       WHERE ar.attendance_id = audit_events.resource_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
    )
  );
