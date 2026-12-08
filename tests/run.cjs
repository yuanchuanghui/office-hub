const {spawnSync}=require('node:child_process'),path=require('node:path');
for(const name of ['wecom-archive','wecom-archive-http','archive-local-save','workspace','workspaces','groups-tables','flow-groups','inspections','inspection-dedup','inspection-recovery','table-rules','table-capacity','table-tolerance','table-workflows','table-workflows-http','chat-writeback','chat-help','wps-adapter','wps-oauth','wps-sync','wps-diagnostics','counter','counter-period','greeting-period','event','operations','safety','customer-groups','separation','http-login']){
  const result=spawnSync(process.execPath,[path.join(__dirname,'test-'+name+'.cjs')],{stdio:'inherit',env:process.env});
  if(result.status!==0)process.exit(result.status||1);
}
