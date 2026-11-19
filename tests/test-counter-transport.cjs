// Loaded only by the isolated counter test child process; never sends a network message.
global.fetch=async(url,options)=>{const value=JSON.parse(options.body);return {ok:true,json:async()=>({errcode:JSON.stringify(value).includes('FAIL')?400:0,errmsg:'test response'})};};
// OfficeHub tests.
