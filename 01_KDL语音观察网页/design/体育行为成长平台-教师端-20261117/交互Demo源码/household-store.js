// 家庭资料单独存放。学生和家长提交资料时不写教师账本，附件与所属记录同事务保存。
const householdStore=(()=>{
  const childId="junior-1-016",person=2,dbName="kdl-sports-household-demo-v1";
  const pulseKey=dbName+"-changed",maxBytes=12*1024*1024;
  let opening,reading,readAgain=false,rows=[],loaded=false,writeGeneration=0;
  const listeners=new Set();
  function open(){
    if(!opening)opening=new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        db.createObjectStore("entries",{keyPath:"id"}).createIndex("child","childId");
        db.createObjectStore("files");
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        db.onversionchange=()=>{db.close();opening=undefined;};
        resolve(db);
      };
    }).catch(error=>{opening=undefined;throw error;});
    return opening;
  }
  function result(request){
    return new Promise((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }
  function reload(){
    readAgain=true;
    if(!reading)reading=(async()=>{
      const db=await open();
      while(readAgain){
        readAgain=false;
        const generation=writeGeneration;
        const values=await result(db.transaction("entries").objectStore("entries").index("child").getAll(childId));
        if(generation!==writeGeneration){readAgain=true;continue;}
        const changed=JSON.stringify(values)!==JSON.stringify(rows);
        rows=values;loaded=true;
        if(changed)for(const fn of listeners)fn();
      }
    })().finally(()=>{reading=null;});
    return reading;
  }
  let channel;
  try{channel=new BroadcastChannel(pulseKey);}catch{}
  function updateFromPeer(){reload().catch(()=>{});}
  if(channel)channel.onmessage=updateFromPeer;
  window.addEventListener("storage",event=>{if(event.key===pulseKey)updateFromPeer();});
  window.addEventListener("focus",updateFromPeer);
  async function attachmentInfo(file){
    if(!file||!file.size||file.size>maxBytes)throw Error("请选一份 12 MB 以内的照片或 PDF。");
    const bytes=new Uint8Array(await file.slice(0,32).arrayBuffer());
    const signature=String.fromCharCode(...bytes);
    let type="";
    if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)type="image/jpeg";
    else if(signature.startsWith("\x89PNG\r\n\x1a\n"))type="image/png";
    else if(signature.startsWith("RIFF")&&signature.slice(8,12)==="WEBP")type="image/webp";
    else if(signature.slice(4,8)==="ftyp"&&/heic|heix|hevc|mif1/.test(signature.slice(8)))type="image/heic";
    else if(signature.startsWith("%PDF-"))type="application/pdf";
    if(!type)throw Error("请选择 JPG、PNG、WebP、HEIC 照片或 PDF 记录。");
    return {name:file.name,type,size:file.size};
  }
  async function write({id,expected,author,kind,date,values,file}){
    if(!["parent","student"].includes(author)||!["workout","reflection","rating","week"].includes(kind)||
      (kind==="week"&&author!=="parent")||(kind==="reflection"&&author!=="student"))throw Error("当前身份无法保存这项记录。");
    const attachment=file?await attachmentInfo(file):null;
    const db=await open();
    const committed=await new Promise((resolve,reject)=>{
      const tx=db.transaction(["entries","files"],"readwrite");
      const entries=tx.objectStore("entries"),get=entries.get(id);
      let failure,row;
      tx.oncomplete=()=>resolve(row);
      tx.onabort=()=>reject(failure||tx.error||Error("本机存储未能保存这条记录。"));
      get.onsuccess=()=>{
        const prior=get.result;
        if((prior?.revision||0)!==expected||(prior&&(prior.childId!==childId||prior.author!==author||prior.kind!==kind))){
          failure=Error("这条记录已在另一处更新。请返回查看最新版，再修改。");tx.abort();return;
        }
        const now=new Date().toISOString();
        row={id,childId,person,author,kind,date,values,revision:expected+1,
          createdAt:prior?.createdAt||now,updatedAt:now,attachment:attachment||prior?.attachment||null};
        if(kind==="week"&&values.completeness===houseCompleteness[2]){
          const activities=entries.index("child").getAll(childId);
          activities.onsuccess=()=>{
            if(activities.result.some(item=>item.kind==="workout"&&weekStart(item.date)===date)){
              failure=Error("这一周已有锻炼记录，请核对回顾情况。");tx.abort();
            }else entries.put(row);
          };
        }else entries.put(row);
        if(file)tx.objectStore("files").put(file.slice(0,file.size,attachment.type),id);
      };
    });
    ++writeGeneration;
    rows=[...rows.filter(row=>row.id!==id),committed].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    for(const fn of listeners)fn();
    try{channel?.postMessage(id);}catch{}
    try{localStorage.setItem(pulseKey,id+"-"+Date.now());}catch{}
    updateFromPeer();
  }
  async function fileFor(id){
    if(!rows.some(row=>row.id===id&&row.childId===childId&&row.attachment))return null;
    const db=await open();
    return result(db.transaction("files").objectStore("files").get(id));
  }
  return {childId,person,reload,write,fileFor,rows:()=>rows,loaded:()=>loaded,onChange:fn=>listeners.add(fn)};
})();
