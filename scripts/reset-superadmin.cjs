// Offline recovery: stop the app first; its storage lock prevents concurrent resets.
const crypto=require('node:crypto'),{promisify}=require('node:util');
const {Storage}=require('../backend/storage');
async function resetSuperadmin(storage,email,password){
  if(typeof password!=='string'||password.length<6||password.length>128)throw Error('密码必须为6—128位');
  const db=await storage.init();
  const owner=(db.accounts||[]).find(u=>u.email===email.trim().toLowerCase()&&u.role==='superadmin');
  if(!owner)throw Error('指定邮箱不是现有超级管理员，未做修改');
  const salt=crypto.randomBytes(16).toString('hex');
  owner.passwordHash=salt+':'+(await promisify(crypto.scrypt)(password,salt,64)).toString('hex');
  owner.mustChangePassword=false;
  db.sessions=(db.sessions||[]).filter(s=>s.userId!==owner.id);
  db.audit||=[];db.audit.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),actorId:null,actor:'服务器维护者',action:'password.owner-recovery',target:owner.id,ip:'local-cli',details:{sessionsRevoked:true}});
  await storage.save(db);
}
function hiddenPassword(prompt){
  if(!process.stdin.isTTY)throw Error('请在终端交互运行；自动化场景须显式使用 --password-stdin');
  process.stdout.write(prompt);process.stdin.setRawMode(true);process.stdin.resume();process.stdin.setEncoding('utf8');
  return new Promise((resolve,reject)=>{let value='';function finish(error){process.stdin.removeListener('data',read);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');error?reject(error):resolve(value);}function read(chunk){for(const c of chunk){if(c==='\u0003')return finish(Error('已取消'));if(c==='\r'||c==='\n')return finish();if(c==='\u007f'||c==='\b')value=value.slice(0,-1);else if(c>=' '&&value.length<129)value+=c;}}process.stdin.on('data',read);});
}
async function main(){
  const email=process.argv[2];if(!email||email.startsWith('-'))throw Error('用法：node reset-superadmin.cjs 超级管理员邮箱 [--password-stdin]（先停止服务，加载相同数据库环境配置）');
  let password,confirm;
  if(process.argv[3]==='--password-stdin'){
    let raw='';for await(const chunk of process.stdin){raw+=chunk;if(raw.length>1024)throw Error('输入过长');}
    [password,confirm]=raw.replace(/\r/g,'').split('\n');
  }else{password=await hiddenPassword('新密码（输入不显示）：');confirm=await hiddenPassword('再次输入新密码：');}
  if(password!==confirm)throw Error('两次密码不一致');
  const storage=new Storage();try{await resetSuperadmin(storage,email,password);console.log('密码已恢复，旧登录会话已撤销，操作已记录。现在可以启动 OfficeHub。');}finally{await storage.close();}
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={resetSuperadmin};
// OfficeHub scripts.
