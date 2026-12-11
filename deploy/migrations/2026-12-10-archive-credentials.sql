-- OfficeHub V6 incremental credential repair: no DDL or destructive DML required.
-- Existing wecom_archive_config.payload stores encrypted appSecretEncrypted and
-- customerCredentialSource; existing state payload stores credential check metadata.
-- Department snapshots reuse the existing workspace details persistence.
-- Do not replace an existing Secret or infer a credential from display names.
-- The application preserves memberSecretEncrypted, RSA keys, cursor and messages.
-- Prior identity table migration remains 2026-12-09-archive-identity.sql.
SELECT 'OfficeHub V6 reuses existing JSON payload columns; no schema changes required' AS migration_note;
