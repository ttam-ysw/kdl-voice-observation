// Reachability is separate from whether every local record has been accepted.
export function createConnectionState({now=()=>Date.now()}={}){
 let lastSuccess=null,failures=0,nextAttempt=0,error=null;
 function success(){lastSuccess=now();failures=0;nextAttempt=0;error=null;}
 function failure(e){
  if(e.status>=400&&e.status<500&&e.status!==401){success();return;}
  error=e;failures++;nextAttempt=now()+Math.min(30000,5000*2**Math.min(failures-1,3));
 }
 function view({pending=0,online=true,localError=false}={}){
  const elapsed=lastSuccess===null?Infinity:now()-lastSuccess;
  let state=error?.status===401?'auth':!failures?(lastSuccess===null?'initial':'connected'):elapsed<20000||failures<2?'recovering':!online?'offline':error?.status>=500?'server':'unavailable';
  const labels={auth:'登录已失效',initial:'正在连接',connected:'已连接',recovering:'连接恢复中',offline:'离线',server:'服务器暂不可用',unavailable:'连接暂不可用'};
  const description=state==='auth'?'请重新打开原测试链接，本机记录仍保留。':state==='recovering'?'正在自动恢复连接，本机记录仍保留。':state==='offline'||state==='unavailable'||state==='server'?'本机记录仍保留，稍后自动重试。':localError?'云端连接正常，本机更新需要重试。':pending?'云端连接正常，仍有记录等待同步。':'云端连接正常。';
  return {state,label:pending&&state==='connected'?`待同步 ${pending}`:labels[state],description,failures,lastSuccess,nextAttempt};
 }
 return {success,failure,view,due:({force=false}={})=>force||error?.status!==401&&now()>=nextAttempt};
}
