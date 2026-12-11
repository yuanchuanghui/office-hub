-- OfficeHub V7: additive and idempotent. Run against the existing OfficeHub database.
-- Existing employees, contacts, messages, permissions and sync cursor are preserved.
-- The application also executes CREATE TABLE IF NOT EXISTS at startup.
CREATE TABLE IF NOT EXISTS wecom_archive_relations (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_groups (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_identity_tasks (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_name_history (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_message_index (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_group_members (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- No ALTER, DROP, TRUNCATE, DELETE or UPDATE is required for V7.
-- New diagnostic metadata reuses wecom_archive_sync_state.payload.
-- New encrypted index backups live under the original DATA_DIR/archive-index-backups.
SELECT 'archive-v7 additive tables ready; original messages unchanged' AS migration_status;
