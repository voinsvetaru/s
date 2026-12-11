-- Cancelled sessions are immutable for trainers. Owner/admin retain controlled
-- correction access; this is enforced independently of the HTTP API.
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
           AND gs.status <> 'cancelled'
           AND gm.pupil_id = attendance_records.pupil_id
           AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
           AND gta.revoked_at IS NULL
           AND gm.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS attendance_records_trainer_update ON school.attendance_records;
CREATE POLICY attendance_records_trainer_update ON school.attendance_records
  FOR UPDATE TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_sessions gs
        JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
        JOIN school.group_memberships gm ON gm.group_id = gs.group_id
       WHERE gs.session_id = attendance_records.session_id
         AND gs.status <> 'cancelled'
         AND gm.pupil_id = attendance_records.pupil_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
         AND gm.status = 'active'
    )
  )
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_sessions gs
        JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
        JOIN school.group_memberships gm ON gm.group_id = gs.group_id
       WHERE gs.session_id = attendance_records.session_id
         AND gs.status <> 'cancelled'
         AND gm.pupil_id = attendance_records.pupil_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
         AND gm.status = 'active'
    )
  );
