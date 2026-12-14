-- Pass 17: enforce reversal integrity at the database boundary.
-- Ledger rows remain append-only; no accounting sign or amount semantics change.

CREATE OR REPLACE FUNCTION school.enforce_membership_ledger_reversal_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, school
AS $fn$
DECLARE
  source_entry school.membership_ledger_entries%ROWTYPE;
BEGIN
  IF NEW.entry_type <> 'reversal' THEN
    RETURN NEW;
  END IF;

  SELECT *
    INTO source_entry
    FROM school.membership_ledger_entries
   WHERE ledger_entry_id = NEW.reverses_entry_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'reversal source entry does not exist'
      USING ERRCODE = '23503',
            CONSTRAINT = 'membership_ledger_reversal_source_fkey';
  END IF;

  IF source_entry.entry_type = 'reversal' THEN
    RAISE EXCEPTION 'a reversal cannot reverse another reversal'
      USING ERRCODE = '23514',
            CONSTRAINT = 'membership_ledger_reversal_integrity';
  END IF;

  IF NEW.membership_id IS DISTINCT FROM source_entry.membership_id
     OR NEW.pupil_id IS DISTINCT FROM source_entry.pupil_id
     OR NEW.currency IS DISTINCT FROM source_entry.currency
     OR NEW.amount_minor IS DISTINCT FROM source_entry.amount_minor THEN
    RAISE EXCEPTION 'reversal must match source membership, pupil, currency and amount'
      USING ERRCODE = '23514',
            CONSTRAINT = 'membership_ledger_reversal_integrity';
  END IF;

  RETURN NEW;
END;
$fn$;

REVOKE ALL ON FUNCTION school.enforce_membership_ledger_reversal_integrity() FROM PUBLIC;

DROP TRIGGER IF EXISTS membership_ledger_reversal_integrity ON school.membership_ledger_entries;
CREATE TRIGGER membership_ledger_reversal_integrity
  BEFORE INSERT ON school.membership_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION school.enforce_membership_ledger_reversal_integrity();

COMMENT ON FUNCTION school.enforce_membership_ledger_reversal_integrity() IS
  'Database invariant: a reversal targets an original non-reversal entry and matches its membership, pupil, currency and amount. Single-reversal uniqueness remains enforced by membership_ledger_single_reversal_idx.';
