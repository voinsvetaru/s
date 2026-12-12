-- Grant data maintenance to the dedicated migration/operator role only.
-- school_owner is a non-superuser and is never loaded into the HTTP application.
-- FORCE RLS remains active; this explicit policy is its bounded operator exception.
DROP POLICY IF EXISTS operator_manage_roles ON school.user_role_assignments;
CREATE POLICY operator_manage_roles ON school.user_role_assignments
  FOR ALL TO school_owner
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS operator_manage_leads ON school.leads;
CREATE POLICY operator_manage_leads ON school.leads
  FOR ALL TO school_owner
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS operator_manage_bookings ON school.bookings;
CREATE POLICY operator_manage_bookings ON school.bookings
  FOR ALL TO school_owner
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS operator_manage_audit ON school.audit_events;
CREATE POLICY operator_manage_audit ON school.audit_events
  FOR ALL TO school_owner
  USING (true)
  WITH CHECK (true);
