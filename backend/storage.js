const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_SETTINGS = { company: '栖木科技', timezone: 'Asia/Shanghai' };
const ARCHIVE_COLLECTIONS={wecomArchiveMembers:'wecom_archive_members',wecomArchiveContacts:'wecom_archive_contacts',wecomArchiveConversations:'wecom_archive_conversations',wecomArchiveMessages:'wecom_archive_messages',wecomArchiveMedia:'wecom_archive_media',wecomArchiveSyncLogs:'wecom_archive_sync_logs',wecomArchiveAuditLogs:'wecom_archive_audit_logs',wecomArchivePermissions:'wecom_archive_permissions',wecomArchiveRelations:'wecom_archive_relations',wecomArchiveGroups:'wecom_archive_groups',wecomArchiveIdentityTasks:'wecom_archive_identity_tasks',wecomArchiveNameHistory:'wecom_archive_name_history',wecomArchiveMessageIndex:'wecom_archive_message_index',wecomArchiveGroupMembers:'wecom_archive_group_members'};

function defaults() {
  return { channels: [], channelGroups: [], flowGroups: [], flows: [], runs: [], meetings: [], docs: [], tables: [], inspections: [], inspectionRuns: [], reminderDeliveries: [], tableBots: [], tableChatRules: [], tableChatJobs: [], wpsAuthorizations: [], wpsOAuthStates: [], wecomArchiveMembers: [], wecomArchiveContacts: [], wecomArchiveConversations: [], wecomArchiveMessages: [], wecomArchiveMedia: [], wecomArchiveSyncLogs: [], wecomArchiveAuditLogs: [], wecomArchivePermissions: [], wecomArchiveRelations: [], wecomArchiveGroups: [], wecomArchiveIdentityTasks: [], wecomArchiveNameHistory: [], wecomArchiveMessageIndex: [], wecomArchiveGroupMembers: [], workspaces: [], settings: { ...DEFAULT_SETTINGS }, jobs: [], alerts: [] };
}

function mergeDefaults(value) {
  const base = defaults();
  return {
    ...base,
    ...(value || {}),
    channels: Array.isArray(value?.channels) ? value.channels : [],
    workspaces: Array.isArray(value?.workspaces) ? value.workspaces : [],
    channelGroups: Array.isArray(value?.channelGroups) ? value.channelGroups : [],
    flowGroups: Array.isArray(value?.flowGroups) ? value.flowGroups : [],
    flows: Array.isArray(value?.flows) ? value.flows : [],
    runs: Array.isArray(value?.runs) ? value.runs : [],
    meetings: Array.isArray(value?.meetings) ? value.meetings : [],
    docs: Array.isArray(value?.docs) ? value.docs : [],
    tables: Array.isArray(value?.tables) ? value.tables : [],
    inspections: Array.isArray(value?.inspections) ? value.inspections : [],
    inspectionRuns: Array.isArray(value?.inspectionRuns) ? value.inspectionRuns : [],
    tableBots: Array.isArray(value?.tableBots) ? value.tableBots : [],
    tableChatRules: Array.isArray(value?.tableChatRules) ? value.tableChatRules : [],
    tableChatJobs: Array.isArray(value?.tableChatJobs) ? value.tableChatJobs : [],
    reminderDeliveries: Array.isArray(value?.reminderDeliveries) ? value.reminderDeliveries : [],
    wpsAuthorizations: Array.isArray(value?.wpsAuthorizations) ? value.wpsAuthorizations : [],
    wpsOAuthStates: Array.isArray(value?.wpsOAuthStates) ? value.wpsOAuthStates : [],
    ...Object.fromEntries(['wecomArchiveMembers','wecomArchiveContacts','wecomArchiveConversations','wecomArchiveMessages','wecomArchiveMedia','wecomArchiveSyncLogs','wecomArchiveAuditLogs','wecomArchivePermissions','wecomArchiveRelations','wecomArchiveGroups','wecomArchiveIdentityTasks','wecomArchiveNameHistory','wecomArchiveMessageIndex','wecomArchiveGroupMembers'].map(key=>[key,Array.isArray(value?.[key])?value[key]:[]])),
    jobs: Array.isArray(value?.jobs) ? value.jobs : [],
    alerts: Array.isArray(value?.alerts) ? value.alerts : [],
    settings: { ...DEFAULT_SETTINGS, ...(value?.settings || {}) },
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function toSqlTime(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

function fromSqlTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value).replace(' ', 'T') + (String(value).endsWith('Z') ? '' : 'Z');
}

function json(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS wecom_archive_group_members (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_relations (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_groups (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_identity_tasks (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_name_history (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_message_index (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_entities (kind VARCHAR(32) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(kind,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_config (workspace_id VARCHAR(64) PRIMARY KEY, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_sync_state (workspace_id VARCHAR(64) PRIMARY KEY, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_members (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_contacts (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_conversations (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, kind VARCHAR(24), last_message_at DATETIME(3), payload JSON NOT NULL, PRIMARY KEY(workspace_id,id), INDEX idx_archive_conversations_time(workspace_id,last_message_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_messages (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, msg_id VARCHAR(128), seq DECIMAL(20,0) NOT NULL, conversation_id VARCHAR(191), member_id VARCHAR(128), sent_at DATETIME(3), status VARCHAR(24), payload JSON NOT NULL, PRIMARY KEY(workspace_id,id), UNIQUE KEY uq_archive_seq(workspace_id,seq), INDEX idx_archive_msgid(workspace_id,msg_id), INDEX idx_archive_time(workspace_id,sent_at), INDEX idx_archive_conversation_time(workspace_id,conversation_id,sent_at), INDEX idx_archive_member_time(workspace_id,member_id,sent_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_media (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, message_id VARCHAR(191), payload JSON NOT NULL, PRIMARY KEY(workspace_id,id), INDEX idx_archive_media_message(workspace_id,message_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_sync_logs (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, at DATETIME(3), payload JSON NOT NULL, PRIMARY KEY(workspace_id,id), INDEX idx_archive_sync_time(workspace_id,at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_audit_logs (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, at DATETIME(3), payload JSON NOT NULL, PRIMARY KEY(workspace_id,id), INDEX idx_archive_audit_time(workspace_id,at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS wecom_archive_permissions (workspace_id VARCHAR(64) NOT NULL, id VARCHAR(191) NOT NULL, payload JSON NOT NULL, PRIMARY KEY(workspace_id,id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS officehub_workspace_data (id INT PRIMARY KEY, payload JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_channels (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  secret TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'unverified',
  verified_at DATETIME(3) NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_flows (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  trigger_type VARCHAR(20) NOT NULL,
  trigger_label VARCHAR(30) NULL,
  channel_id VARCHAR(36) NOT NULL,
  format VARCHAR(20) NOT NULL,
  message TEXT NOT NULL,
  greeting VARCHAR(20) NOT NULL DEFAULT 'none',
  mention_mode VARCHAR(20) NOT NULL DEFAULT 'none',
  mention_targets JSON NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  frequency VARCHAR(20) NULL,
  schedule_times JSON NULL,
  schedule_days JSON NULL,
  legacy_time CHAR(5) NULL,
  legacy_day CHAR(1) NULL,
  last_run_at DATETIME(3) NULL,
  next_run_at DATETIME(3) NULL,
  event_token VARCHAR(128) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NULL,
  deleted_at DATETIME(3) NULL,
  purge_at DATETIME(3) NULL,
  INDEX idx_flows_due (enabled, trigger_type, next_run_at),
  INDEX idx_flows_trash (deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_runs (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  flow_id VARCHAR(36) NULL,
  name VARCHAR(100) NOT NULL,
  channel VARCHAR(100) NULL,
  trigger_type VARCHAR(20) NOT NULL,
  started_at DATETIME(3) NOT NULL,
  finished_at DATETIME(3) NULL,
  success TINYINT(1) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL,
  test_clock VARCHAR(40) NULL,
  result VARCHAR(500) NULL,
  error VARCHAR(500) NULL,
  INDEX idx_runs_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_meetings (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  meeting_date CHAR(10) NOT NULL,
  meeting_time CHAR(5) NOT NULL,
  owner VARCHAR(60) NULL,
  status VARCHAR(30) NULL,
  created_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_docs (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  doc_type VARCHAR(30) NOT NULL,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_settings (
  setting_key VARCHAR(80) NOT NULL PRIMARY KEY,
  setting_value TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_jobs (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  flow_id VARCHAR(36) NOT NULL,
  idempotency_key VARCHAR(180) NOT NULL,
  scheduled_at DATETIME(3) NOT NULL,
  status VARCHAR(20) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  run_id VARCHAR(36) NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_jobs_idempotency (idempotency_key),
  INDEX idx_jobs_status (status, scheduled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS officehub_alerts (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  severity VARCHAR(20) NOT NULL,
  title VARCHAR(160) NOT NULL,
  message VARCHAR(500) NOT NULL,
  flow_id VARCHAR(36) NULL,
  acknowledged TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_alerts_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`;

function createPool(mysql) {
  const required = ['MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE'];
  const missing = required.filter(name => !process.env[name]);
  if (missing.length) throw Error(`MySQL 配置不完整，缺少：${missing.join(', ')}`);
  const connectionLimit=Number(process.env.MYSQL_POOL_SIZE||10);
  if(!Number.isInteger(connectionLimit)||connectionLimit<2||connectionLimit>100)throw Error('MYSQL_POOL_SIZE 必须为 2—100 的整数，包含一个实例锁连接');
  return mysql.createPool({
    host: process.env.MYSQL_HOST,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    waitForConnections: true,
    connectTimeout: 5000,
    connectionLimit,
    queueLimit: 0,
    timezone: 'Z',
    dateStrings: true,
    charset: 'utf8mb4',
  });
}

async function mysqlLoad(pool) {
  const db = defaults();
  const [entities] = await pool.query('SELECT kind,id,payload FROM officehub_entities');
  const migrated=entities.some(e=>e.kind==='meta'&&e.id==='version');
  if(!migrated){
    const [extra] = await pool.query('SELECT payload FROM officehub_workspace_data WHERE id=1');
    if(extra.length)Object.assign(db,json(extra[0].payload,{}));
  }
  const [channels] = await pool.query('SELECT * FROM officehub_channels ORDER BY created_at ASC');
  db.channels = channels.map(row => ({ id: row.id, name: row.name, secret: row.secret, status: row.status, verifiedAt: fromSqlTime(row.verified_at), lastError: row.last_error, createdAt: fromSqlTime(row.created_at) }));
  const [flows] = await pool.query('SELECT * FROM officehub_flows ORDER BY created_at DESC');
  db.flows = flows.map(row => ({ id: row.id, name: row.name, trigger: row.trigger_type, triggerLabel: row.trigger_label, channelId: row.channel_id, format: row.format, message: row.message, greeting: row.greeting, mentionMode: row.mention_mode, mentionTargets: json(row.mention_targets, []), enabled: Boolean(row.enabled), frequency: row.frequency || undefined, times: json(row.schedule_times, undefined), days: json(row.schedule_days, undefined), time: row.legacy_time || undefined, day: row.legacy_day || undefined, lastRunAt: fromSqlTime(row.last_run_at), nextRunAt: fromSqlTime(row.next_run_at), eventToken: row.event_token, createdAt: fromSqlTime(row.created_at), updatedAt: fromSqlTime(row.updated_at), deletedAt: fromSqlTime(row.deleted_at), purgeAt: fromSqlTime(row.purge_at) }));
  const [runs] = await pool.query('SELECT * FROM officehub_runs ORDER BY started_at DESC');
  db.runs = runs.map(row => ({ id: row.id, flowId: row.flow_id, name: row.name, channel: row.channel, trigger: row.trigger_type, startedAt: fromSqlTime(row.started_at), finishedAt: fromSqlTime(row.finished_at), success: Boolean(row.success), status: row.status, testClock: row.test_clock, result: row.result, error: row.error }));
  const [meetings] = await pool.query('SELECT * FROM officehub_meetings ORDER BY created_at DESC');
  db.meetings = meetings.map(row => ({ id: row.id, title: row.title, date: row.meeting_date, time: row.meeting_time, owner: row.owner, status: row.status, createdAt: fromSqlTime(row.created_at) }));
  const [docs] = await pool.query('SELECT * FROM officehub_docs ORDER BY updated_at DESC');
  db.docs = docs.map(row => ({ id: row.id, title: row.title, type: row.doc_type, updatedAt: fromSqlTime(row.updated_at) }));
  const [settings] = await pool.query('SELECT setting_key, setting_value FROM officehub_settings');
  for (const row of settings) { try { db.settings[row.setting_key] = JSON.parse(row.setting_value); } catch { db.settings[row.setting_key] = row.setting_value; } }
  const [jobs] = await pool.query('SELECT * FROM officehub_jobs ORDER BY scheduled_at DESC');
  db.jobs = jobs.map(row => ({ id: row.id, flowId: row.flow_id, idempotencyKey: row.idempotency_key, scheduledAt: fromSqlTime(row.scheduled_at), status: row.status, attempts: row.attempts, runId: row.run_id, lastError: row.last_error, createdAt: fromSqlTime(row.created_at), updatedAt: fromSqlTime(row.updated_at) }));
  const [alerts] = await pool.query('SELECT * FROM officehub_alerts ORDER BY created_at DESC');
  db.alerts = alerts.map(row => ({ id: row.id, severity: row.severity, title: row.title, message: row.message, flowId: row.flow_id, acknowledged: Boolean(row.acknowledged), createdAt: fromSqlTime(row.created_at) }));
  for(const flow of db.flows)if(db.flowCounters?.[flow.id])flow.counter=db.flowCounters[flow.id];
  delete db.flowCounters;
  if (migrated) {
    const flowsById=new Map(db.flows.map(f=>[f.id,f])),jobsById=new Map(db.jobs.map(j=>[j.id,j])),runsById=new Map(db.runs.map(r=>[r.id,r]));
    for (const key of ['accounts','workspaces','tables','inspections','inspectionRuns','reminderDeliveries','tableBots','tableChatRules','tableChatJobs','wpsAuthorizations','wpsOAuthStates','channelGroups','flowGroups','sessions','audit','customerConnections','customerPlans','customerRuns','wecomArchiveMembers','wecomArchiveContacts','wecomArchiveConversations','wecomArchiveMessages','wecomArchiveMedia','wecomArchiveSyncLogs','wecomArchiveAuditLogs','wecomArchivePermissions','wecomArchiveRelations','wecomArchiveGroups','wecomArchiveIdentityTasks','wecomArchiveNameHistory','wecomArchiveMessageIndex','wecomArchiveGroupMembers']) db[key] = [];
    db.details = {};
    for (const row of entities) {
      const value = json(row.payload, {});
      if (['accounts','workspaces','tables','inspections','inspectionRuns','reminderDeliveries','tableBots','tableChatRules','tableChatJobs','wpsAuthorizations','wpsOAuthStates','channelGroups','flowGroups','sessions','audit','customerConnections','customerPlans','customerRuns','wecomArchiveMembers','wecomArchiveContacts','wecomArchiveConversations','wecomArchiveMessages','wecomArchiveMedia','wecomArchiveSyncLogs','wecomArchiveAuditLogs','wecomArchivePermissions','wecomArchiveRelations','wecomArchiveGroups','wecomArchiveIdentityTasks','wecomArchiveNameHistory','wecomArchiveMessageIndex','wecomArchiveGroupMembers'].includes(row.kind)) db[row.kind].push(value);
      if (row.kind === 'details') db.details[row.id] = value;
      if (row.kind === 'flowMeta') { const flow=flowsById.get(row.id); if(flow)Object.assign(flow,value); }
      if (row.kind === 'jobMeta') { const job=jobsById.get(row.id); if(job)Object.assign(job,value); }
      if (row.kind === 'runMeta') { const run=runsById.get(row.id); if(run)Object.assign(run,value); }
    }
    db.audit.sort((a,b)=>b.at.localeCompare(a.at));
  }
  for(const [key,table] of Object.entries(ARCHIVE_COLLECTIONS)){
    const [stored]=await pool.query('SELECT workspace_id,payload FROM '+table);
    const initialized=new Set();
    for(const row of stored){const target=row.workspace_id==='default'?db:db.workspaces.find(w=>w.id===row.workspace_id)?.data;if(!target)continue;if(!initialized.has(row.workspace_id)){target[key]=[];initialized.add(row.workspace_id);}target[key].push(json(row.payload,{}));}
  }
  for(const [table,key] of [['wecom_archive_config','wecomArchive'],['wecom_archive_sync_state','wecomArchiveState']]){
    const [stored]=await pool.query('SELECT workspace_id,payload FROM '+table);
    for(const row of stored){const target=row.workspace_id==='default'?db:db.workspaces.find(w=>w.id===row.workspace_id)?.data;if(!target)continue;target.details||={};target.details[key]=json(row.payload,{});}
  }
  for(const workspace of db.workspaces||[]){workspace.data||={};for(const key of Object.keys(ARCHIVE_COLLECTIONS))workspace.data[key]||=[];workspace.data.details||={};}
  return db;
}

function envFlag(name) {
  return ['1', 'true', 'yes', 'on'].includes(String(process.env[name] || '').trim().toLowerCase());
}

async function mysqlHasBusinessData(pool) {
  const [rows] = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM officehub_channels) +
      (SELECT COUNT(*) FROM officehub_flows) +
      (SELECT COUNT(*) FROM officehub_runs) +
      (SELECT COUNT(*) FROM officehub_meetings) +
      (SELECT COUNT(*) FROM officehub_docs) +
      (SELECT COUNT(*) FROM officehub_settings) +
      (SELECT COUNT(*) FROM officehub_jobs) +
      (SELECT COUNT(*) FROM officehub_alerts) +
      (SELECT COUNT(*) FROM officehub_workspace_data) +
      (SELECT COUNT(*) FROM officehub_entities WHERE kind NOT IN ('meta')) AS total
  `);
  return Number(rows[0]?.total || 0) > 0;
}

async function autoMigrateJson(pool, sourceFile) {
  if (!envFlag('OFFICEHUB_AUTO_MIGRATE_JSON')) return false;
  const [markers] = await pool.query("SELECT id FROM officehub_entities WHERE kind='meta' AND id='json-auto-migration' LIMIT 1");
  if (markers.length) return false;
  const sourceExists = fs.existsSync(sourceFile);
  if (await mysqlHasBusinessData(pool)) {
    if (!sourceExists) return false;
    throw Error('自动迁移已停止：目标 MySQL 已有业务数据，未发现本程序的迁移标记，拒绝覆盖。请关闭 OFFICEHUB_AUTO_MIGRATE_JSON 或使用空数据库。');
  }
  if (!sourceExists) {
    throw Error(`自动迁移已开启，但找不到本地数据文件：${sourceFile}`);
  }
  let state;
  try {
    state = mergeDefaults(JSON.parse(fs.readFileSync(sourceFile, 'utf8')));
  } catch (error) {
    throw Error(`自动迁移读取本地 JSON 失败，请保留原文件并修复后重试：${error.message}`);
  }
  // Verify the original key before committing encrypted credentials to MySQL.
  const credentials=[...state.channels,...(state.customerConnections||[]),...(state.tableBots||[])];
  if(credentials.length){
    try{
      const key=crypto.createHash('sha256').update(fs.readFileSync(path.join(process.env.DATA_DIR||path.resolve(__dirname,'..','data'),'.encryption-key'))).digest();
      for(const item of credentials){
        const b=Buffer.from(item.secret,'base64'),decipher=crypto.createDecipheriv('aes-256-gcm',key,b.subarray(0,12));
        decipher.setAuthTag(b.subarray(12,28));decipher.update(b.subarray(28));decipher.final();
      }
    }catch{throw Error('自动迁移已停止：原 .encryption-key 缺失或无法解密连接凭据。请同时上传原 JSON 和密钥，不要使用新密钥。');}
  }
  const emptyPrevious = rowSets(defaults());
  emptyPrevious.get('officehub_entities').rows.clear();
  await mysqlSave(pool, state, emptyPrevious, [['json-auto-migration', JSON.stringify({ source: path.basename(sourceFile), migratedAt: new Date().toISOString() })]]);
  console.log(JSON.stringify({
    level: 'info',
    event: 'storage.json_auto_migrated',
    source: path.basename(sourceFile),
    channels: state.channels.length,
    flows: state.flows.length,
    runs: state.runs.length,
  }));
  return true;
}

function rowSets(state, extraMeta = []) {
  const sets = new Map();
  function collect(sql, rows) {
    const match = /INSERT INTO (\w+) \(([^)]+)\)/.exec(sql);
    const table=match[1], columns=match[2].split(',');
    const keyCount=table==='officehub_entities'||table.startsWith('wecom_archive_')&&!['wecom_archive_config','wecom_archive_sync_state'].includes(table)?2:1;
    sets.set(table,{columns,keyCount,rows:new Map(rows.map(row=>[JSON.stringify(row.slice(0,keyCount)),row]))});
  }
  collect( 'INSERT INTO officehub_channels (id,name,secret,status,verified_at,last_error,created_at) VALUES (?,?,?,?,?,?,?)', state.channels.map(c => [c.id,c.name,c.secret,c.status||'unverified',toSqlTime(c.verifiedAt),c.lastError||null,toSqlTime(c.createdAt)||toSqlTime(new Date())]));
  collect( 'INSERT INTO officehub_flows (id,name,trigger_type,trigger_label,channel_id,format,message,greeting,mention_mode,mention_targets,enabled,frequency,schedule_times,schedule_days,legacy_time,legacy_day,last_run_at,next_run_at,event_token,created_at,updated_at,deleted_at,purge_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', state.flows.map(f => [f.id,f.name,f.trigger,f.triggerLabel||null,f.channelId,f.format||'text',f.message,f.greeting||'none',f.mentionMode||'none',JSON.stringify(f.mentionTargets||[]),f.enabled?1:0,f.frequency||null,f.times?JSON.stringify(f.times):null,f.days?JSON.stringify(f.days):null,f.time||null,f.day==null?null:String(f.day),toSqlTime(f.lastRunAt),toSqlTime(f.nextRunAt),f.eventToken||null,toSqlTime(f.createdAt)||toSqlTime(new Date()),toSqlTime(f.updatedAt),toSqlTime(f.deletedAt),toSqlTime(f.purgeAt)]));
  collect( 'INSERT INTO officehub_runs (id,flow_id,name,channel,trigger_type,started_at,finished_at,success,status,test_clock,result,error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', state.runs.map(r => [r.id,r.flowId||null,r.name,r.channel||null,r.trigger||'manual',toSqlTime(r.startedAt)||toSqlTime(new Date()),toSqlTime(r.finishedAt),r.success?1:0,r.status||'success',r.testClock||null,r.result||null,r.error||null]));
  collect( 'INSERT INTO officehub_meetings (id,title,meeting_date,meeting_time,owner,status,created_at) VALUES (?,?,?,?,?,?,?)', state.meetings.map(m => [m.id,m.title,m.date,m.time,m.owner||null,m.status||null,toSqlTime(m.createdAt)||toSqlTime(new Date())]));
  collect( 'INSERT INTO officehub_docs (id,title,doc_type,updated_at) VALUES (?,?,?,?)', state.docs.map(d => [d.id,d.title,d.type||'模板',toSqlTime(d.updatedAt)||toSqlTime(new Date())]));
  collect( 'INSERT INTO officehub_settings (setting_key,setting_value) VALUES (?,?)', Object.entries(state.settings||{}).map(([key,value]) => [key,typeof value==='string'?value:JSON.stringify(value)]));
  collect( 'INSERT INTO officehub_jobs (id,flow_id,idempotency_key,scheduled_at,status,attempts,run_id,last_error,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', state.jobs.map(j => [j.id,j.flowId,j.idempotencyKey,toSqlTime(j.scheduledAt)||toSqlTime(new Date()),j.status,j.attempts||0,j.runId||null,j.lastError||null,toSqlTime(j.createdAt)||toSqlTime(new Date()),toSqlTime(j.updatedAt)||toSqlTime(new Date())]));
  collect( 'INSERT INTO officehub_alerts (id,severity,title,message,flow_id,acknowledged,created_at) VALUES (?,?,?,?,?,?,?)', state.alerts.map(a => [a.id,a.severity,a.title,a.message,a.flowId||null,a.acknowledged?1:0,toSqlTime(a.createdAt)||toSqlTime(new Date())]));
  const entities=[['meta','version',JSON.stringify(1)], ...extraMeta.map(([id,payload])=>['meta',id,payload])];
  for(const key of ['accounts','workspaces','tables','inspections','inspectionRuns','reminderDeliveries','tableBots','tableChatRules','tableChatJobs','wpsAuthorizations','wpsOAuthStates','channelGroups','flowGroups','sessions','audit','customerConnections','customerPlans','customerRuns']) for(const item of state[key]||[]){
    if(key==='workspaces'&&item.data){const copy={...item,data:{...item.data,details:{...item.data.details}}};for(const archiveKey of Object.keys(ARCHIVE_COLLECTIONS))delete copy.data[archiveKey];delete copy.data.details.wecomArchive;delete copy.data.details.wecomArchiveState;entities.push([key,item.id,JSON.stringify(copy)]);}
    else entities.push([key,item.id,JSON.stringify(item)]);
  }
  for(const [key,value] of Object.entries(state.details||{}))if(!['wecomArchive','wecomArchiveState'].includes(key))entities.push(['details',key,JSON.stringify(value)]);
  const scopes=[['default',state],...(state.workspaces||[]).filter(w=>w.id!=='default').map(w=>[w.id,w.data||{}])];
  for(const [key,table] of Object.entries(ARCHIVE_COLLECTIONS)){
    const items=scopes.flatMap(([workspaceId,data])=>(data[key]||[]).map(item=>[workspaceId,item]));
    if(key==='wecomArchiveMessages')collect('INSERT INTO '+table+' (workspace_id,id,msg_id,seq,conversation_id,member_id,sent_at,status,payload) VALUES (?,?,?,?,?,?,?,?,?)',items.map(([w,x])=>[w,x.id,x.msgId||null,String(x.seq||0),x.conversationId||null,x.memberId||null,toSqlTime(x.sentAt),x.status||null,JSON.stringify(x)]));
    else if(key==='wecomArchiveConversations')collect('INSERT INTO '+table+' (workspace_id,id,kind,last_message_at,payload) VALUES (?,?,?,?,?)',items.map(([w,x])=>[w,x.id,x.kind||null,toSqlTime(x.lastMessageAt),JSON.stringify(x)]));
    else if(key==='wecomArchiveMedia')collect('INSERT INTO '+table+' (workspace_id,id,message_id,payload) VALUES (?,?,?,?)',items.map(([w,x])=>[w,x.id,x.messageId||null,JSON.stringify(x)]));
    else if(key==='wecomArchiveSyncLogs'||key==='wecomArchiveAuditLogs')collect('INSERT INTO '+table+' (workspace_id,id,at,payload) VALUES (?,?,?,?)',items.map(([w,x])=>[w,x.id,toSqlTime(x.at),JSON.stringify(x)]));
    else collect('INSERT INTO '+table+' (workspace_id,id,payload) VALUES (?,?,?)',items.map(([w,x])=>[w,x.id,JSON.stringify(x)]));
  }
  for(const [table,key] of [['wecom_archive_config','wecomArchive'],['wecom_archive_sync_state','wecomArchiveState']])collect('INSERT INTO '+table+' (workspace_id,payload) VALUES (?,?)',scopes.filter(([,data])=>data.details?.[key]).map(([w,data])=>[w,JSON.stringify(data.details[key])]));
  for(const f of state.flows)entities.push(['flowMeta',f.id,JSON.stringify({counter:f.counter})]);
  for(const r of state.runs)entities.push(['runMeta',r.id,JSON.stringify({counterAfter:r.counterAfter,resolution:r.resolution,resolvedAt:r.resolvedAt,resolvedBy:r.resolvedBy,deliveryStartedAt:r.deliveryStartedAt})]);
  for(const j of state.jobs)entities.push(['jobMeta',j.id,JSON.stringify({payloadHash:j.payloadHash})]);
  collect('INSERT INTO officehub_entities (kind,id,payload) VALUES (?,?,?)',entities);
  return sets;
}
async function mysqlSave(pool, state, previous, extraMeta = []) {
  const next=rowSets(state, extraMeta), connection=await pool.getConnection();
  try {
    await connection.beginTransaction();
    for(const [table,set] of next) {
      const before=previous?.get(table)?.rows || new Map();
      for(const [key,row] of before) if(!set.rows.has(key)) {
        await connection.query('DELETE FROM '+table+' WHERE '+set.columns.slice(0,set.keyCount).map(c=>c+'=?').join(' AND '),row.slice(0,set.keyCount));
      }
      const sql='INSERT INTO '+table+' ('+set.columns.join(',')+') VALUES ('+set.columns.map(()=>'?').join(',')+') ON DUPLICATE KEY UPDATE '+set.columns.slice(set.keyCount).map(c=>c+'=VALUES('+c+')').join(',');
      for(const [key,row] of set.rows) if(JSON.stringify(before.get(key))!==JSON.stringify(row))await connection.query(sql,row);
    }
    await connection.commit();
    return next;
  } catch(error) { await connection.rollback(); throw error; } finally { connection.release(); }
}

class Storage {
  constructor() {
    this.driver = String(process.env.DB_DRIVER || (process.env.MYSQL_HOST ? 'mysql' : 'json')).toLowerCase();
    this.dataDir = process.env.DATA_DIR || path.resolve(__dirname, '..', 'data');
    this.file = path.join(this.dataDir, 'officehub.json');
    this.pool = null;
    this.queue = Promise.resolve();
    this.lastError = null;
  }
  async readArchiveConfig(workspaceId) {
    await this.queue;
    if (this.lastError) throw Error('存储已暂停写入');
    if (this.driver === 'mysql') {
      const [rows] = await this.pool.execute('SELECT payload FROM wecom_archive_config WHERE workspace_id=?',[workspaceId]);
      if (!rows.length) return {};
      return typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload;
    }
    const root = JSON.parse(await fs.promises.readFile(this.file,'utf8'));
    const space = workspaceId === 'default' ? root : root.workspaces?.find(w=>w.id===workspaceId)?.data;
    return space?.details?.wecomArchive || {};
  }
  async archiveStorageInfo({includeDatabase=false}={}){
    const result={driver:this.driver,file:this.file};if(this.driver!=='mysql')return result;
    if(includeDatabase){result.host=process.env.MYSQL_HOST;result.port=Number(process.env.MYSQL_PORT||3306);result.database=process.env.MYSQL_DATABASE;
      try{const names=[...Object.values(ARCHIVE_COLLECTIONS),'wecom_archive_config','wecom_archive_sync_state'];const [tables]=await this.pool.query('SELECT TABLE_NAME AS tableName, DATA_LENGTH AS dataBytes, INDEX_LENGTH AS indexBytes FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('+names.map(()=>'?').join(',')+')',names);result.tables=tables.map(x=>({tableName:x.tableName,dataBytes:Number(x.dataBytes||0),indexBytes:Number(x.indexBytes||0)}));}catch{result.allocationError='数据库未返回共享表分配量；逻辑记录及磁盘文件统计仍可查看';}}
    return result;
  }
  async init() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (this.driver !== 'mysql') {
      this.lockFile=path.join(this.dataDir,'.officehub.lock');
      try { this.lockFd=fs.openSync(this.lockFile,'wx',0o600); }
      catch(error) {
        if(error.code!=='EEXIST')throw error;
        let pid; try { pid=Number(fs.readFileSync(this.lockFile,'utf8')); } catch {}
        if(!Number.isInteger(pid)||pid<=0)throw Error('数据目录锁无效，请确认没有服务使用该目录后再处理锁文件');
        try { process.kill(pid,0); throw Error('已有 OfficeHub 进程使用此数据目录，请勿重复启动'); }
        catch(e) { if(e.code!=='ESRCH')throw e; }
        fs.unlinkSync(this.lockFile); this.lockFd=fs.openSync(this.lockFile,'wx',0o600);
      }
      fs.writeFileSync(this.lockFd,String(process.pid));
      this.exitHandler=()=>this.releaseFileLock();process.once('exit',this.exitHandler);
      try { return mergeDefaults(JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
      catch (error) { if (error.code !== 'ENOENT') throw Error('数据文件读取失败，请保留原文件并检查 JSON，防止覆盖历史数据'); return defaults(); }
    }
    let mysql;
    try { mysql = require('mysql2/promise'); } catch { throw Error('已选择 MySQL，但 mysql2 未安装，请运行 npm install'); }
    this.pool = createPool(mysql);
    this.lockConnection=await this.pool.getConnection();
    const lockName='officehub:'+crypto.createHash('sha256').update(process.env.MYSQL_DATABASE).digest('hex').slice(0,40);
    const [locks]=await this.lockConnection.query('SELECT GET_LOCK(?,0) AS acquired',[lockName]);
    if(Number(locks[0].acquired)!==1){await this.lockConnection.release();this.lockConnection=null;throw Error('已有 OfficeHub 服务连接此数据库；当前调度器仅支持单实例');}
    this.lockConnection.on('error',error=>{this.lastError=Object.assign(Error('数据库实例锁连接中断，等待恢复'),{code:error.code||'PROTOCOL_CONNECTION_LOST'});});
    const connection = await this.pool.getConnection();
    try {
      for (const statement of SCHEMA.split(';').map(s => s.trim()).filter(Boolean)) await connection.query(statement);
    } finally { connection.release(); }
    await autoMigrateJson(this.pool, process.env.OFFICEHUB_MIGRATION_SOURCE || this.file);
    const db = await mysqlLoad(this.pool);
    this.previous=rowSets(db);
    // Force the first entity write to migrate the legacy workspace blob atomically.
    const [marker]=await this.pool.query("SELECT id FROM officehub_entities WHERE kind='meta' AND id='version'");
    if(!marker.length)this.previous.get('officehub_entities').rows.clear();
    return db;
  }
  async save(value) {
    if(this.lastError)throw Object.assign(Error('存储已暂停写入，请修复故障并重启服务'),{statusCode:503});
    const snapshot=mergeDefaults(clone(value));
    const task=this.queue.then(async()=>{
      if(this.lastError)throw Object.assign(Error('存储已暂停写入，请修复故障并重启服务'),{statusCode:503});
      if(this.driver==='mysql') { this.previous=await mysqlSave(this.pool,snapshot,this.previous);return; }
      const temp=this.file+'.tmp';let fd;
      try { fd=fs.openSync(temp,'w',0o600);fs.writeFileSync(fd,JSON.stringify(snapshot,null,2));fs.fsyncSync(fd); }
      finally { if(fd!==undefined)fs.closeSync(fd); }
      // Windows scanners/readers can briefly hold the destination. Retain atomic
      // replacement and both files on failure; never delete the original to retry.
      for(let attempt=0;;attempt++){
        try{fs.renameSync(temp,this.file);break;}
        catch(error){if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=5)throw error;await new Promise(resolve=>setTimeout(resolve,10*2**attempt));}
      }
    });
    this.queue=task.catch(error=>{this.lastError=error;console.error(JSON.stringify({level:'error',event:'storage.save_failed',message:'持久化失败，写入和调度已暂停'}));});
    return task;
  }
  releaseFileLock() { if(this.lockFd!==undefined){fs.closeSync(this.lockFd);this.lockFd=undefined;try{fs.unlinkSync(this.lockFile);}catch{}} }
  async close() {
    await this.queue;
    if(this.lockConnection){this.lockConnection.destroy();this.lockConnection=null;}
    if(this.pool){const pool=this.pool;this.pool=null;await pool.end();}
    this.releaseFileLock();
    if(this.exitHandler)process.removeListener('exit',this.exitHandler);
  }
}

module.exports = { Storage, defaults, mergeDefaults, SCHEMA, rowSets, mysqlSave };
// OfficeHub backend.
