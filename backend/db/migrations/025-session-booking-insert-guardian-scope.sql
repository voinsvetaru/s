-- Pass 68: require an active guardian-family relationship for family booking inserts.
-- The earlier policy checked only that the pupil had an active family link;
-- it did not bind that link to the authenticated guardian.

DROP POLICY IF EXISTS session_bookings_request_insert ON school.session_bookings;
CREATE POLICY session_bookings_request_insert ON school.session_bookings
  FOR INSERT TO school_runtime
  WITH CHECK (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      requested_by_user_id = school.current_user_id()
      AND status = 'requested'
      AND EXISTS (
        SELECT 1
          FROM school.group_sessions gs
          JOIN school.group_memberships gm
            ON gm.group_id = gs.group_id
           AND gm.pupil_id = session_bookings.pupil_id
           AND gm.group_membership_id = session_bookings.membership_id
         WHERE gs.session_id = session_bookings.session_id
           AND gs.status = 'scheduled'
           AND gm.status = 'active'
           AND (gm.starts_on IS NULL OR gm.starts_on <= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date)
           AND (gm.ends_on IS NULL OR gm.ends_on >= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date)
      )
      AND (
        EXISTS (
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
      )
    )
  );
