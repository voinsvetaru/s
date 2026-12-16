-- Pass4 slice 2: relation-based family, pupil and trainer/group access.
-- All records are synthetic in CI. No real student/family data is seeded.

CREATE OR REPLACE FUNCTION school.has_school_role(role_names text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, school
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM school.user_role_assignments ura
     WHERE ura.user_id = NULLIF(current_setting('app.user_id', true), '')
       AND ura.scope_type = 'school'
       AND ura.revoked_at IS NULL
       AND ura.role = ANY(role_names)
  );
$$;
REVOKE ALL ON FUNCTION school.has_school_role(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION school.has_school_role(text[]) TO school_runtime, school_owner;

CREATE TABLE IF NOT EXISTS school.families (
  family_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_label varchar(80) NOT NULL DEFAULT 'Family',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school.pupils (
  pupil_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name varchar(120) NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school.family_guardians (
  guardian_link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES school.families(family_id) ON DELETE RESTRICT,
  guardian_user_id text NOT NULL,
  relationship_label varchar(40),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS family_guardians_user_active_idx
  ON school.family_guardians (guardian_user_id, family_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS family_guardians_family_active_idx
  ON school.family_guardians (family_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS school.family_pupils (
  family_pupil_link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES school.families(family_id) ON DELETE RESTRICT,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  relationship_label varchar(40),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS family_pupils_active_unique_idx
  ON school.family_pupils (family_id, pupil_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS family_pupils_pupil_active_idx
  ON school.family_pupils (pupil_id, family_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS school.student_identity_links (
  student_link_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS student_identity_links_active_unique_idx
  ON school.student_identity_links (user_id, pupil_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS student_identity_links_user_active_idx
  ON school.student_identity_links (user_id, pupil_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS school.training_groups (
  group_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_name varchar(100) NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school.group_trainer_assignments (
  trainer_assignment_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES school.training_groups(group_id) ON DELETE RESTRICT,
  trainer_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS group_trainer_assignments_user_active_idx
  ON school.group_trainer_assignments (trainer_user_id, group_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS group_trainer_assignments_group_active_idx
  ON school.group_trainer_assignments (group_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS school.group_memberships (
  group_membership_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES school.training_groups(group_id) ON DELETE RESTRICT,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
  starts_on date,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS group_memberships_active_unique_idx
  ON school.group_memberships (group_id, pupil_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS group_memberships_pupil_idx
  ON school.group_memberships (pupil_id, group_id);

CREATE TABLE IF NOT EXISTS school.group_sessions (
  session_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES school.training_groups(group_id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  location_label varchar(120),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'cancelled', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS group_sessions_group_starts_idx
  ON school.group_sessions (group_id, starts_at);

CREATE TABLE IF NOT EXISTS school.attendance_records (
  attendance_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES school.group_sessions(session_id) ON DELETE RESTRICT,
  pupil_id uuid NOT NULL REFERENCES school.pupils(pupil_id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'not_marked'
    CHECK (status IN ('not_marked', 'present', 'absent', 'late', 'excused')),
  recorded_by_user_id text,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, pupil_id)
);
CREATE INDEX IF NOT EXISTS attendance_records_pupil_idx
  ON school.attendance_records (pupil_id, session_id);

-- Every private table is protected, including reads made through nested policy subqueries.
ALTER TABLE school.families ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.families FORCE ROW LEVEL SECURITY;
ALTER TABLE school.pupils ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.pupils FORCE ROW LEVEL SECURITY;
ALTER TABLE school.family_guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.family_guardians FORCE ROW LEVEL SECURITY;
ALTER TABLE school.family_pupils ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.family_pupils FORCE ROW LEVEL SECURITY;
ALTER TABLE school.student_identity_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.student_identity_links FORCE ROW LEVEL SECURITY;
ALTER TABLE school.training_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.training_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE school.group_trainer_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.group_trainer_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE school.group_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.group_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE school.group_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.group_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE school.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE school.attendance_records FORCE ROW LEVEL SECURITY;

-- Guardian identities can read only their own active family link.
DROP POLICY IF EXISTS family_guardians_read_scope ON school.family_guardians;
CREATE POLICY family_guardians_read_scope ON school.family_guardians
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (guardian_user_id = NULLIF(current_setting('app.user_id', true), '') AND revoked_at IS NULL)
  );

DROP POLICY IF EXISTS families_read_scope ON school.families;
CREATE POLICY families_read_scope ON school.families
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.family_guardians fg
      WHERE fg.family_id = families.family_id
        AND fg.guardian_user_id = NULLIF(current_setting('app.user_id', true), '')
        AND fg.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS family_pupils_read_scope ON school.family_pupils;
CREATE POLICY family_pupils_read_scope ON school.family_pupils
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM school.family_guardians fg
        WHERE fg.family_id = family_pupils.family_id
          AND fg.guardian_user_id = NULLIF(current_setting('app.user_id', true), '')
          AND fg.revoked_at IS NULL
      )
    )
    OR (
      revoked_at IS NULL
      AND EXISTS (
        SELECT 1 FROM school.student_identity_links sil
        WHERE sil.pupil_id = family_pupils.pupil_id
          AND sil.user_id = NULLIF(current_setting('app.user_id', true), '')
          AND sil.revoked_at IS NULL
      )
    )
  );

DROP POLICY IF EXISTS student_identity_links_read_scope ON school.student_identity_links;
CREATE POLICY student_identity_links_read_scope ON school.student_identity_links
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (user_id = NULLIF(current_setting('app.user_id', true), '') AND revoked_at IS NULL)
  );

-- A pupil is visible to their linked guardian/student or to a trainer of an assigned group.
DROP POLICY IF EXISTS pupils_read_scope ON school.pupils;
CREATE POLICY pupils_read_scope ON school.pupils
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.family_pupils fp
      WHERE fp.pupil_id = pupils.pupil_id AND fp.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.group_memberships gm
      WHERE gm.pupil_id = pupils.pupil_id AND gm.status = 'active'
    )
  );

DROP POLICY IF EXISTS group_trainer_assignments_read_scope ON school.group_trainer_assignments;
CREATE POLICY group_trainer_assignments_read_scope ON school.group_trainer_assignments
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (trainer_user_id = NULLIF(current_setting('app.user_id', true), '') AND revoked_at IS NULL)
  );

-- Only assigned trainers can see a group's roster. A guardian/student sees only their linked pupil rows.
DROP POLICY IF EXISTS group_memberships_read_scope ON school.group_memberships;
CREATE POLICY group_memberships_read_scope ON school.group_memberships
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR (
      status = 'active'
      AND EXISTS (
        SELECT 1 FROM school.family_pupils fp
        WHERE fp.pupil_id = group_memberships.pupil_id AND fp.revoked_at IS NULL
      )
    )
    OR EXISTS (
      SELECT 1 FROM school.group_trainer_assignments gta
      WHERE gta.group_id = group_memberships.group_id
        AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
        AND gta.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS training_groups_read_scope ON school.training_groups;
CREATE POLICY training_groups_read_scope ON school.training_groups
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.group_trainer_assignments gta
      WHERE gta.group_id = training_groups.group_id
        AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
        AND gta.revoked_at IS NULL
    )
    OR EXISTS (
      SELECT 1 FROM school.group_memberships gm
      WHERE gm.group_id = training_groups.group_id AND gm.status = 'active'
    )
  );

DROP POLICY IF EXISTS group_sessions_read_scope ON school.group_sessions;
CREATE POLICY group_sessions_read_scope ON school.group_sessions
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1 FROM school.group_memberships gm
      WHERE gm.group_id = group_sessions.group_id AND gm.status = 'active'
    )
    OR EXISTS (
      SELECT 1 FROM school.group_trainer_assignments gta
      WHERE gta.group_id = group_sessions.group_id
        AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
        AND gta.revoked_at IS NULL
    )
  );

-- The session + membership combination ensures guardians/students see only their own attendance.
DROP POLICY IF EXISTS attendance_records_read_scope ON school.attendance_records;
CREATE POLICY attendance_records_read_scope ON school.attendance_records
  FOR SELECT TO school_runtime
  USING (
    school.has_school_role(ARRAY['owner', 'admin']::text[])
    OR EXISTS (
      SELECT 1
        FROM school.group_sessions gs
        JOIN school.group_memberships gm ON gm.group_id = gs.group_id
       WHERE gs.session_id = attendance_records.session_id
         AND gm.pupil_id = attendance_records.pupil_id
         AND gm.status = 'active'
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
         AND gm.pupil_id = attendance_records.pupil_id
         AND gta.trainer_user_id = NULLIF(current_setting('app.user_id', true), '')
         AND gta.revoked_at IS NULL
         AND gm.status = 'active'
    )
  );

-- School operator may provision and revoke relationships. Runtime API is read-only except attendance updates.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'families', 'pupils', 'family_guardians', 'family_pupils', 'student_identity_links',
    'training_groups', 'group_trainer_assignments', 'group_memberships', 'group_sessions', 'attendance_records'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS operator_manage_%I ON school.%I', table_name, table_name);
    EXECUTE format(
      'CREATE POLICY operator_manage_%I ON school.%I FOR ALL TO school_owner USING (true) WITH CHECK (true)',
      table_name, table_name
    );
  END LOOP;
END
$$;

GRANT USAGE ON SCHEMA school TO school_runtime;
GRANT SELECT ON
  school.families, school.pupils, school.family_guardians, school.family_pupils,
  school.student_identity_links, school.training_groups, school.group_trainer_assignments,
  school.group_memberships, school.group_sessions, school.attendance_records
TO school_runtime;
GRANT UPDATE (status, recorded_by_user_id, recorded_at) ON school.attendance_records TO school_runtime;
