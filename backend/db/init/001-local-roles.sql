-- Docker-only bootstrap for a fresh local volume. Passwords are development examples.
CREATE ROLE school_runtime LOGIN PASSWORD 'school-runtime-dev-only';
CREATE ROLE school_auth LOGIN PASSWORD 'school-auth-dev-only';

CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION school_owner;
CREATE SCHEMA IF NOT EXISTS school AUTHORIZATION school_owner;

GRANT USAGE ON SCHEMA auth TO school_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE school_owner IN SCHEMA auth
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO school_auth;
ALTER DEFAULT PRIVILEGES FOR ROLE school_owner IN SCHEMA auth
  GRANT USAGE, SELECT ON SEQUENCES TO school_auth;

GRANT USAGE ON SCHEMA school TO school_runtime;
