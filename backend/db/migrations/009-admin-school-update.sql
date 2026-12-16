-- Owner/admin may update explicitly allowlisted school directory fields.
DO $$
DECLARE
  item text;
BEGIN
  FOREACH item IN ARRAY ARRAY[
    'families', 'pupils', 'family_pupils', 'family_guardians',
    'training_groups', 'group_trainer_assignments', 'group_memberships',
    'group_sessions', 'student_identity_links'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS school_admin_update_%I ON school.%I', item, item);
    EXECUTE format(
      'CREATE POLICY school_admin_update_%I ON school.%I FOR UPDATE TO school_runtime USING (school.has_school_role(ARRAY[''owner'', ''admin'']::text[])) WITH CHECK (school.has_school_role(ARRAY[''owner'', ''admin'']::text[]))',
      item, item
    );
  END LOOP;
END
$$;

GRANT UPDATE (family_label, status) ON school.families TO school_runtime;
GRANT UPDATE (display_name, status) ON school.pupils TO school_runtime;
GRANT UPDATE (revoked_at) ON school.family_pupils TO school_runtime;
GRANT UPDATE (revoked_at) ON school.family_guardians TO school_runtime;
GRANT UPDATE (group_name, status) ON school.training_groups TO school_runtime;
GRANT UPDATE (revoked_at) ON school.group_trainer_assignments TO school_runtime;
GRANT UPDATE (status, starts_on, ends_on) ON school.group_memberships TO school_runtime;
GRANT UPDATE (starts_at, ends_at, location_label, status) ON school.group_sessions TO school_runtime;
GRANT UPDATE (revoked_at) ON school.student_identity_links TO school_runtime;
