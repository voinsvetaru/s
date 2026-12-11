-- Trainers may create attendance only for pupils in active memberships of
-- sessions belonging to their active assigned groups. Owner/admin can perform
-- controlled school-wide corrections; all requests are stamped by the API.
DROP POLICY IF EXISTS attendance_records_trainer_insert ON school.attendance_records;
CREATE POLICY attendance_records_trainer_insert ON school.attendance_records
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      recorded_by_user_id = NULLIF(current_setting('app.user_id', true), '')
      AND EXISTS (
        SELECT 1
          FROM school.group_sessions gs
          JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
          JOIN school.group_memberships gm ON gm.group_id = gs.group_id
         WHERE gs.session_id = attendance_records.session_id
           AND gm.pupil_id = attendance_records.pupil_id
           AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
           AND gta.revoked_at IS NULL
           AND gm.status = 'active'
      )
    )
  );

GRANT INSERT (session_id, pupil_id, status, recorded_by_user_id, recorded_at)
  ON school.attendance_records TO school_runtime;
