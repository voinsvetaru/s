-- Docker/CI bootstrap for a fresh local volume.
-- The built-in postgres user runs this script; school_owner is a NON-superuser migration/operator role.
CREATE ROLE school_owner LOGIN PASSWORD 'school-owner-dev-only'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE school_runtime LOGIN PASSWORD 'school-runtime-dev-only'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE school_auth LOGIN PASSWORD 'school-auth-dev-only'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION school_owner;
CREATE SCHEMA IF NOT EXISTS school AUTHORIZATION school_owner;

GRANT USAGE ON SCHEMA auth TO school_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE school_owner IN SCHEMA auth
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO school_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE school_owner IN SCHEMA auth
  GRANT USAGE, SELECT ON SEQUENCES TO school_auth;

GRANT USAGE ON SCHEMA school TO school_runtime;

-- Grant only database connection and schema-creation rights to the dedicated migration role.
-- The API/runtime role cannot create schemas, tables or roles.
DO $$
BEGIN
  EXECUTE format(
    'GRANT CONNECT, CREATE ON DATABASE %I TO school_owner',
    current_database()
  );
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO school_runtime, school_auth',
    current_database()
  );
END
$$;
