import { inflateSync } from 'fflate';
// A same-origin worker with a fixed output allocation. The caller terminates it
// after eight seconds; a forged compressed size cannot allocate an unbounded result.
interface InflateScope { onmessage:((event:MessageEvent<{bytes:Uint8Array;size:number}>)=>void)|null; postMessage(message:unknown,transfer?:Transferable[]):void }
const scope=self as unknown as InflateScope;
scope.onmessage=(event)=>{try{const {bytes,size}=event.data;if(!Number.isInteger(size)||size<0||size>16*1024*1024||bytes.length>12*1024*1024)throw Error('Excel解压长度无效');const result=inflateSync(bytes,{out:new Uint8Array(size+1)});if(result.length!==size)throw Error('Excel解压长度不一致');scope.postMessage({ok:true,bytes:result},[result.buffer]);}catch(cause){scope.postMessage({ok:false,error:cause instanceof Error?cause.message:'Excel解压失败'});}};
