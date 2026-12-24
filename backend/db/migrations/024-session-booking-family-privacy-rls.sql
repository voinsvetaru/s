-- Pass 60 (renumbered in Pass 62): bind family booking reads to authenticated identities.
-- Migration 020 provides school.current_user_id() as the verified transaction identity.

DROP POLICY IF EXISTS session_bookings_read_scope ON school.session_bookings;
CREATE POLICY session_bookings_read_scope ON school.session_bookings
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_sessions gs
        JOIN school.group_trainer_assignments gta ON gta.group_id = gs.group_id
       WHERE gs.session_id = session_bookings.session_id
         AND gta.trainer_user_id = school.current_user_id()
         AND gta.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1
        FROM school.family_pupils fp
        JOIN school.family_guardians fg ON fg.family_id = fp.family_id
       WHERE fp.pupil_id = session_bookings.pupil_id
         AND fp.revoked_at IS NULL
         AND fg.guardian_user_id = school.current_user_id()
         AND fg.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1
        FROM school.student_identity_links sil
       WHERE sil.pupil_id = session_bookings.pupil_id
         AND sil.user_id = school.current_user_id()
         AND sil.revoked_at IS NULL
    )
  );
