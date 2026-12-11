-- Additive, idempotent migration. Existing archive messages are untouched.
-- Identity corpId and composite relation identities are stored in JSON payloads; sensitive display names are encrypted fields.
CREATE TABLE IF NOT EXISTS wecom_archive_relations (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_groups (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_identity_tasks (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_name_history (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_message_index (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_group_members (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
