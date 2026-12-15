#!/usr/bin/env sh
set -eu

: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"
: "${STAGING_DATA_CLASS:?STAGING_DATA_CLASS is required}"
if [ "$STAGING_DATA_CLASS" != "synthetic-only" ]; then
  echo "Refusing backup/restore drill: STAGING_DATA_CLASS must be synthetic-only." >&2
  exit 1
fi

docker run --rm --network host \
  -e PGPASSWORD="$POSTGRES_PASSWORD" \
  postgres:17-alpine sh -eu <<'CONTAINER_SCRIPT'
pg_dump --host 127.0.0.1 --username postgres --dbname voinsvetaru --format custom --no-owner --no-acl --file /tmp/school-staging.dump
dropdb --if-exists --host 127.0.0.1 --username postgres voinsvetaru_restore_check
createdb --host 127.0.0.1 --username postgres voinsvetaru_restore_check
pg_restore --exit-on-error --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --no-owner --no-acl /tmp/school-staging.dump

source_tables=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('school','auth') ORDER BY 1")
restored_tables=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('school','auth') ORDER BY 1")
if [ "$source_tables" != "$restored_tables" ]; then
  echo "Restored table inventory differs from source." >&2
  exit 1
fi
for table in $source_tables; do
  source_count=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT count(*) FROM $table")
  restored_count=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT count(*) FROM $table")
  if [ "$source_count" != "$restored_count" ]; then
    echo "Row count mismatch for $table: source=$source_count restored=$restored_count" >&2
    exit 1
  fi
done
source_rls=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT n.nspname || '.' || c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'school' AND c.relkind = 'r' ORDER BY 1")
restored_rls=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT n.nspname || '.' || c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'school' AND c.relkind = 'r' ORDER BY 1")
if [ "$source_rls" != "$restored_rls" ]; then
  echo "Restored RLS enable/force inventory differs from source." >&2
  exit 1
fi

source_policies=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT schemaname || '.' || tablename || ':' || policyname || ':' || cmd || ':' || roles::text || ':' || COALESCE(qual, '') || ':' || COALESCE(with_check, '') FROM pg_policies WHERE schemaname = 'school' ORDER BY 1")
restored_policies=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT schemaname || '.' || tablename || ':' || policyname || ':' || cmd || ':' || roles::text || ':' || COALESCE(qual, '') || ':' || COALESCE(with_check, '') FROM pg_policies WHERE schemaname = 'school' ORDER BY 1")
if [ "$source_policies" != "$restored_policies" ]; then
  echo "Restored RLS policy inventory differs from source." >&2
  exit 1
fi

source_definers=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'school' AND p.prosecdef ORDER BY 1")
restored_definers=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'school' AND p.prosecdef ORDER BY 1")
if [ "$source_definers" != "$restored_definers" ]; then
  echo "Restored SECURITY DEFINER function inventory differs from source." >&2
  exit 1
fi

source_migrations=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT count(*)::text || ':' || COALESCE(max(filename), '') FROM school.schema_migrations")
restored_migrations=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT count(*)::text || ':' || COALESCE(max(filename), '') FROM school.schema_migrations")
if [ "$source_migrations" != "$restored_migrations" ]; then
  echo "Restored migration ledger differs from source." >&2
  exit 1
fi

echo "PASS26_BACKUP_RESTORE_OK: synthetic PostgreSQL dump restored; table inventory, row counts, RLS flags/policies, SECURITY DEFINER inventory and migration ledger match."
CONTAINER_SCRIPT
