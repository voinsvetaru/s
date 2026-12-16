-- Narrow owner/admin creation policies for school-managed directory records.
-- Mutations are exposed through typed endpoints only; no generic table API.
DO $$
DECLARE
  item text;
BEGIN
  FOREACH item IN ARRAY ARRAY[
    'families', 'pupils', 'family_pupils',
    'training_groups', 'group_memberships', 'group_sessions'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS school_admin_insert_%I ON school.%I', item, item);
    EXECUTE format(
      'CREATE POLICY school_admin_insert_%I ON school.%I FOR INSERT TO school_runtime WITH CHECK (school.has_school_role(ARRAY[''owner'', ''admin'']::text[]))',
      item, item
    );
  END LOOP;
END
$$;

GRANT INSERT (family_label, status) ON school.families TO school_runtime;
GRANT INSERT (display_name, status) ON school.pupils TO school_runtime;
GRANT INSERT (family_id, pupil_id, relationship_label) ON school.family_pupils TO school_runtime;
GRANT INSERT (group_name, status) ON school.training_groups TO school_runtime;
GRANT INSERT (group_id, pupil_id, status, starts_on, ends_on) ON school.group_memberships TO school_runtime;
GRANT INSERT (group_id, starts_at, ends_at, location_label, status) ON school.group_sessions TO school_runtime;
