// Isolated browser backend only.
const original=global.fetch;
global.fetch=async function(input,options){
  const url=new URL(input);
  if(url.hostname!=='qyapi.weixin.qq.com')return original(input,options);
  const data={errcode:0,errmsg:'ok'};
  if(url.pathname.endsWith('/gettoken'))data.access_token='pause-test-token';
  else if(url.pathname.endsWith('/get_permit_user_list')){
    await new Promise(resolve=>setTimeout(resolve,2400));data.ids=['pause-employee'];
  }else if(url.pathname.endsWith('/department/list'))data.department=[];
  else if(url.pathname.endsWith('/user/get'))Object.assign(data,{userid:url.searchParams.get('userid'),name:'测试员工',department:[]});
  else throw Error('Unexpected isolated fixture request');
  return Response.json(data);
};
