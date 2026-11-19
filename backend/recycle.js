const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
function moveToTrash(flow, now = new Date()) {
  if (flow.deletedAt) return;
  flow.deletedAt = now.toISOString();
  flow.purgeAt = new Date(now.getTime() + RETENTION_MS).toISOString();
  flow.enabled = false;
  flow.nextRunAt = null;
}
function restore(flow) {
  delete flow.deletedAt;
  delete flow.purgeAt;
  flow.enabled = false;
  flow.nextRunAt = null;
}
function purgeExpired(flows, now = new Date()) {
  return flows.filter(f => {if(!f.deletedAt)return true;const deadline=f.purgeAt?Date.parse(f.purgeAt):Date.parse(f.deletedAt)+RETENTION_MS;return !Number.isFinite(deadline)||deadline>now.getTime()});
}
module.exports = { RETENTION_MS, moveToTrash, restore, purgeExpired };
// OfficeHub backend.
