// Small bounded OOXML ZIP reader/writer. No executable workbook parts are loaded.
const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{fatal:true});
async function inflateBounded(bytes:Uint8Array,size:number):Promise<Uint8Array> {
 let stream:DecompressionStream|null=null;try{stream=new DecompressionStream('deflate-raw');}catch{/* Fixed-size worker fallback supports older mobile browsers. */}
 if(stream){const reader=new Blob([bytes.slice().buffer]).stream().pipeThrough(stream).getReader(),parts:Uint8Array[]=[];let length=0;try{for(;;){const result=await reader.read();if(result.done)break;length+=result.value.length;if(length>size||length>16*1024*1024){await reader.cancel();throw Error('Excel解压长度超限');}parts.push(result.value);}}finally{reader.releaseLock();}return join(parts);}
 if(typeof Worker==='undefined')throw Error('当前浏览器不能解压Excel，请将名单另存为CSV后导入');
 return await new Promise((resolve,reject)=>{const worker=new Worker(new URL('./inflate-worker.ts',import.meta.url),{type:'module'}),timer=setTimeout(()=>{worker.terminate();reject(Error('Excel解压超时，请核对文件或另存为CSV'));},8000),finish=()=>{clearTimeout(timer);worker.terminate();};worker.onmessage=(event:MessageEvent<{ok:boolean;bytes?:Uint8Array;error?:string}>)=>{finish();if(event.data.ok&&event.data.bytes?.length===size)resolve(event.data.bytes);else reject(Error(event.data.error||'Excel解压长度不一致'));};worker.onerror=()=>{finish();reject(Error('Excel解压失败，请另存为CSV后导入'));};worker.postMessage({bytes:bytes.slice(),size});});
}
export function crc32(bytes:Uint8Array):number {let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function join(parts:Uint8Array[]):Uint8Array {const bytes=new Uint8Array(parts.reduce((n,part)=>n+part.length,0));let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}return bytes;}
export function writeTgmdZip(files:Record<string,string>):Uint8Array {const local:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;for(const [path,content] of Object.entries(files)){const name=utf8.encode(path),bytes=utf8.encode(content),crc=crc32(bytes),header=new Uint8Array(30),view=new DataView(header.buffer);view.setUint32(0,0x04034b50,true);view.setUint16(4,20,true);view.setUint16(6,0x800,true);view.setUint16(12,33,true);view.setUint32(14,crc,true);view.setUint32(18,bytes.length,true);view.setUint32(22,bytes.length,true);view.setUint16(26,name.length,true);local.push(header,name,bytes);const entry=new Uint8Array(46),cv=new DataView(entry.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(14,33,true);cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);central.push(entry,name);offset+=header.length+name.length+bytes.length;}const directory=join(central),end=new Uint8Array(22),ev=new DataView(end.buffer),count=Object.keys(files).length;ev.setUint32(0,0x06054b50,true);ev.setUint16(8,count,true);ev.setUint16(10,count,true);ev.setUint32(12,directory.length,true);ev.setUint32(16,offset,true);return join([...local,directory,end]);}
export async function readTgmdZip(bytes:Uint8Array):Promise<Map<string,Uint8Array>> {
 if(bytes.length>12*1024*1024||bytes.length<22)throw Error('Excel文件大小无效（上限12MB）');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),inside=(at:number,size:number)=>Number.isInteger(at)&&at>=0&&size>=0&&at+size<=bytes.length;
 let end=-1;for(let at=bytes.length-22;at>=Math.max(0,bytes.length-65557);at--)if(view.getUint32(at,true)===0x06054b50&&inside(at,22)&&at+22+view.getUint16(at+20,true)===bytes.length){end=at;break;}
 if(end<0)throw Error('Excel压缩目录无法读取');
 const count=view.getUint16(end+10,true),start=view.getUint32(end+16,true),directorySize=view.getUint32(end+12,true);
 if(view.getUint16(end+4,true)!==0||view.getUint16(end+6,true)!==0||view.getUint16(end+8,true)!==count||count>1000||!inside(start,directorySize)||start+directorySize!==end)throw Error('不支持此Excel压缩格式');
 const files=new Map<string,Uint8Array>();let at=start,total=0;
 for(let i=0;i<count;i++){
  if(!inside(at,46)||view.getUint32(at,true)!==0x02014b50)throw Error('Excel文件目录损坏');
  const flags=view.getUint16(at+8,true),method=view.getUint16(at+10,true),crc=view.getUint32(at+16,true),compressed=view.getUint32(at+20,true),size=view.getUint32(at+24,true),nameSize=view.getUint16(at+28,true),extra=view.getUint16(at+30,true),comment=view.getUint16(at+32,true),local=view.getUint32(at+42,true);
  if(!inside(at+46,nameSize+extra+comment)||flags&1||method!==0&&method!==8||size>16*1024*1024||(total+=size)>32*1024*1024||!inside(local,30)||view.getUint32(local,true)!==0x04034b50)throw Error('Excel文件加密、过大或压缩格式不受支持');
  const name=decode.decode(bytes.slice(at+46,at+46+nameSize));
  if(!name||name.includes('\\')||name.startsWith('/')||name.split('/').some(part=>part==='..')||files.has(name))throw Error('Excel文件路径无效或重复');
  const localNameSize=view.getUint16(local+26,true),localExtra=view.getUint16(local+28,true),data=local+30+localNameSize+localExtra;
  if(!inside(data,compressed)||data+compressed>start||view.getUint16(local+8,true)!==method||view.getUint16(local+6,true)&1||decode.decode(bytes.slice(local+30,local+30+localNameSize))!==name)throw Error('Excel文件数据不完整');
  let output:Uint8Array;
  if(method===0){if(compressed!==size)throw Error('Excel文件长度不一致');output=bytes.slice(data,data+size);}
  else output=await inflateBounded(bytes.slice(data,data+compressed),size);
  if(output.length!==size||crc32(output)!==crc)throw Error('Excel文件完整性核对失败');
  files.set(name,output);at+=46+nameSize+extra+comment;
 }
 if(at!==start+directorySize)throw Error('Excel文件目录长度不一致');return files;
}
export function xmlText(value:unknown):string {return String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');}
export function columnName(index:number):string {let result='';for(index++;index;index=Math.floor((index-1)/26))result=String.fromCharCode(65+(index-1)%26)+result;return result;}
