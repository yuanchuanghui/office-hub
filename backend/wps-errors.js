// WPS errors describe separate entitlement, application, OAuth and resource checks.
function redact(value,secrets=[]){
 let text=String(value||'');
 for(const secret of secrets.filter(Boolean).sort((a,b)=>String(b).length-String(a).length))text=text.split(String(secret)).join('[已隐藏]');
 return text.replace(/Bearer\s+[^\s"',;]+/gi,'Bearer [已隐藏]').replace(/((?:access_token|refresh_token|client_secret|appkey|appsecret|authorization|code|state)["']?\s*[=:]\s*["']?)[^\s&"',;}]+/gi,'$1[已隐藏]').slice(0,1000);
}
function classify(error,secrets=[]){
 const rawMessage=redact(error?.wpsRawMessage||error?.message||error,secrets);
 const code=String(error?.wpsCode||error?.oauthCode||error?.httpStatus||'');
 const text=rawMessage+' '+code;
 const scopeMatch=/request scopes?\s+['"]([^'"]+)['"]/i.exec(rawMessage);
 const requiredScopes=scopeMatch?[...new Set(scopeMatch[1].match(/kso\.[a-z0-9_.]+/gi)||[])]:[];
 let category='unknown',title='WPS 检查未通过',actions=['保留诊断结果，核对 WPS 应用配置及文件访问范围。'];
 if(/ErrPrivileges|interface_company_doc/i.test(text)){
  category='entitlement';title='WPS 企业接口服务权益不足';actions=['请企业管理员联系 WPS 官方核实并开通报错中的接口服务权益。','企业认证、OAuth 授权和文件共享分别检查；重复授权或分享文件不能代替开通服务权益。','先向 WPS 确认适用套餐或试用权益，再决定是否购买。'];
 }else if(/redirect_uri|回调地址不匹配/i.test(text)){
  category='callback';title='授权回调地址不匹配';actions=['复制授权管理中的完整回调地址，到 WPS 开发者后台 → 安全设置 → 用户授权回调配置保存。','核对协议、主机、端口和路径，然后从 OfficeHub 重新发起授权。'];
 }else if(/invalid_scope|申请的权限未获|只勾选已开通/i.test(text)){
  category='scope';title='当前请求缺少可用的接口授权';actions=['检查应用是否已获批该接口权限，以及当前用户令牌是否包含该权限。','新增接口权限需在 WPS 开发者后台提交版本并审核；之后在 OfficeHub 勾选已开通的能力并重新授权，刷新旧令牌不会自动增加权限。'];
  if(requiredScopes.some(scope=>['kso.file.search','kso.file_search.readwrite'].includes(scope))){
   title='当前访问令牌缺少文件搜索权限';actions=['报错中的 or 表示候选权限，满足其中一项即可，不需要全部申请。','在 WPS 开发者后台申请 kso.file.search；如果应用已开通 kso.file_search.readwrite，也可选择该兼容权限。','权限审核发布后，在 OfficeHub「WPS 授权管理」勾选对应搜索能力、保存配置并重新授权。应用获批和用户令牌获权需要分别完成。','暂不使用搜索时，可用分享链接或已知文件 ID 连接表格，仍需相应链接解析与表格读取权限。'];
  }
 }else if(/invalid_client|unauthorized_client|应用密钥|AppKey|AppID/i.test(text)){
  category='configuration';title='应用配置需检查';actions=['核对 AppID 和对应应用密钥，检查密钥是否已被重置。','确认应用仍启用，配置与 WPS 后台一致。'];
 }else if(/401000001|invalid_grant|invalid_token|授权.*(失效|过期)|尚未.*授权|还没有配置|未.*令牌/.test(text)||error?.httpStatus===401){
  category='authorization';title='账号授权不可用';actions=['进入 WPS 授权管理，重新连接有权访问目标文件的 WPS 账号。'];
 }else if(/403410002|类型不匹配|文件类型/.test(text)){
  category='file_type';title='表格类型与接口不匹配';actions=['重新选择 WPS 多维表格或普通表格；智能表格 ksheet 当前未接入。'];
 }else if(/403410005|不存在|404/.test(text)){
  category='resource';title='目标文件或工作表不可用';actions=['检查文件是否删除，文件 ID 和工作表 ID 是否正确。','确认文件已共享给此连接实际使用的授权账号。'];
 }else if(/403000001|权限不足|PermissionDenied|forbidden/i.test(text)||error?.httpStatus===403){
  category='permission';title='接口或文件访问权限不足';actions=['检查该接口所需权限是否已申请、发布并审核；新增权限后重新授权。','用授权时的同一个 WPS 账号打开源文件，确认它有读取权限。','通用 403 无法单独确定是应用权限还是文件权限，请结合失败步骤核对。'];
 }else if(/429000001|429|频繁|限流/.test(text)){
  category='rate_limit';title='WPS 请求过于频繁';actions=['稍后重试，并适当增加表格同步间隔。'];
 }else if(/signature|签名/i.test(text)){
  category='signature';title='接口签名校验未通过';actions=['核对 OfficeHub 的接口签名开关与 WPS 后台一致，并检查应用密钥及服务器时间。'];
 }else if(/timeout|timed out|fetch failed|ECONN|ENOTFOUND|超时|非 JSON|网络/i.test(text)){
  category='network';title='WPS 网络请求或响应异常';actions=['检查后端服务器能否访问 WPS 官方接口，以及代理、防火墙和网络连接。','稍后重新诊断。'];
 }
 return {category,title,code:code||null,rawMessage,actions,...(requiredScopes.length?{requiredScopes}: {})};
}
module.exports={classify,redact};
