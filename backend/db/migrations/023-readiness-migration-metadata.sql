-- Pass26: allow the runtime readiness probe to read migration metadata only.
-- No migration SQL, secrets, credentials or user data are exposed.
GRANT SELECT ON school.schema_migrations TO school_runtime;
