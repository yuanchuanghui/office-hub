const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
function normalizeSchedule(input) {
  const frequency = input.frequency || 'daily';
  if (!['daily','weekdays','weekly'].includes(frequency)) throw Error('请选择有效的重复周期');
  const raw = input.times === undefined ? [input.time || '09:00'] : input.times;
  if (!Array.isArray(raw) || !raw.length || raw.length > 24 || raw.some(t => typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw Error('请填写 1 至 24 个有效发送时间');
  const times = [...new Set(raw)].sort();
  let days;
  if (frequency === 'daily') days = ALL_DAYS;
  else if (frequency === 'weekdays') days = [1,2,3,4,5];
  else {
    const selected = input.days === undefined ? [input.day ?? 1] : input.days;
    if (!Array.isArray(selected) || !selected.length || selected.some(d => !/^[0-6]$/.test(String(d)))) throw Error('每周执行日至少选择一天');
    days = [...new Set(selected.map(Number))].sort();
  }
  return { frequency, times, time: times[0], days, day: String(days[0]) };
}
function parts(date, timeZone) {
  const values = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' }).formatToParts(date).map(p => [p.type, p.value]));
  return { year:Number(values.year), month:Number(values.month), day:Number(values.day), hour:Number(values.hour), minute:Number(values.minute), second:Number(values.second) };
}
function wallToUTC(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let instant = wall;
  for (let i = 0; i < 4; i++) {
    const observed = parts(new Date(instant), timeZone);
    const observedWall = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute, observed.second);
    const diff = wall - observedWall;
    instant += diff;
    if (!diff) break;
  }
  return new Date(instant);
}
function nextRun(input, from = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const { times, days } = normalizeSchedule(input);
  const local = parts(from, timeZone);
  const base = new Date(Date.UTC(local.year, local.month - 1, local.day));
  for (let offset = 0; offset <= 8; offset++) {
    const date = new Date(base); date.setUTCDate(date.getUTCDate() + offset);
    if (!days.includes(date.getUTCDay())) continue;
    for (const time of times) {
      const [hour, minute] = time.split(':').map(Number);
      const candidate = wallToUTC(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, minute, timeZone);
      if (candidate > from) return candidate.toISOString();
    }
  }
  throw Error('无法计算下一次执行时间');
}
module.exports = { normalizeSchedule, nextRun };
// OfficeHub backend.
