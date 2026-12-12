-- Preserve historical lead rows without inventing consent.
-- Every new public-lead write must carry a server-recorded consent version/time.
ALTER TABLE school.leads
  ADD COLUMN IF NOT EXISTS consent_version varchar(80),
  ADD COLUMN IF NOT EXISTS consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_source text,
  ADD COLUMN IF NOT EXISTS utm_source varchar(120),
  ADD COLUMN IF NOT EXISTS utm_medium varchar(120),
  ADD COLUMN IF NOT EXISTS utm_campaign varchar(160),
  ADD COLUMN IF NOT EXISTS utm_content varchar(160),
  ADD COLUMN IF NOT EXISTS utm_term varchar(160),
  ADD COLUMN IF NOT EXISTS landing_path varchar(300);

DROP POLICY IF EXISTS leads_public_insert ON school.leads;
CREATE POLICY leads_public_insert ON school.leads
  FOR INSERT
  WITH CHECK (
    current_setting('app.access_mode', true) = 'public_lead'
    AND consent_version IS NOT NULL
    AND consent_at IS NOT NULL
    AND consent_source = 'website_form'
  );
