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
  postgres:17-alpine sh -eu -c '
    pg_dump --host 127.0.0.1 --username postgres --dbname voinsvetaru --format custom --no-owner --no-acl --file /tmp/school-staging.dump
    dropdb --if-exists --host 127.0.0.1 --username postgres voinsvetaru_restore_check
    createdb --host 127.0.0.1 --username postgres voinsvetaru_restore_check
    pg_restore --exit-on-error --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --no-owner --no-acl /tmp/school-staging.dump

    source_tables=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru --tuples-only --no-align --command "SELECT quote_ident(schemaname) || '''.''' || quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('''school''','''auth''') ORDER BY 1")
    restored_tables=$(psql --host 127.0.0.1 --username postgres --dbname voinsvetaru_restore_check --tuples-only --no-align --command "SELECT quote_ident(schemaname) || '''.''' || quote_ident(tablename) FROM pg_tables WHERE schemaname IN ('''school''','''auth''') ORDER BY 1")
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
    echo "PASS22_BACKUP_RESTORE_OK: synthetic PostgreSQL dump restored; table inventory and row counts match."
  '
