-- Pass 23: grant the runtime API column-level INSERT access for optional session capacity.
-- Migration 008 intentionally used a column allowlist before capacity existed; adding the
-- column in migration 014 did not expand that allowlist. Keep the narrow privilege model.
GRANT INSERT (capacity) ON school.group_sessions TO school_runtime;
