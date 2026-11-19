const fs = require('node:fs');
const path = require('node:path');
const { Storage, mergeDefaults } = require('../backend/storage');

async function main() {
  const source = path.resolve(process.argv[2] || path.join(process.env.DATA_DIR || path.resolve(__dirname, '..', 'data'), 'officehub.json'));
  const value = mergeDefaults(JSON.parse(fs.readFileSync(source, 'utf8')));
  const storage = new Storage();
  if (storage.driver !== 'mysql') throw Error('迁移脚本需要 DB_DRIVER=mysql，并配置 MYSQL_HOST、MYSQL_DATABASE、MYSQL_USER、MYSQL_PASSWORD');
  try{
    const existing=await storage.init();
    if(['channels','flows','runs','accounts','tables','docs','meetings','jobs'].some(key=>existing[key]?.length))throw Error('目标数据库已有业务数据，已停止迁移，避免覆盖。请使用独立的空数据库。');
    await storage.save(value);
  }finally{await storage.close();}
  console.log(`已迁移：${value.channels.length} 个连接、${value.flows.length} 个流程、${value.runs.length} 条运行记录`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
// OfficeHub scripts.
