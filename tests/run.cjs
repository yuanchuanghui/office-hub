const {spawnSync}=require('node:child_process'),path=require('node:path');
for(const name of ['workspace','counter','counter-period','event','operations','safety','customer-groups','separation']){
  const result=spawnSync(process.execPath,[path.join(__dirname,'test-'+name+'.cjs')],{stdio:'inherit',env:process.env});
  if(result.status!==0)process.exit(result.status||1);
}
