import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {localAssets,outputRoot} from './m014-local.mjs';

/** Rehearsal-only public file reload. No HTTP endpoint, credentials or backend restart. */
export function watchM027Assets({assets,manifest,intervalMs=1000}) {
  let busy=false,closed=false;
  const timer=setInterval(async()=>{
    if(busy||closed)return;busy=true;
    try{
      const announced=JSON.parse(await readFile(join(outputRoot,'build-manifest.json'),'utf8'));
      if(announced.sha256===manifest.sha256)return;
      const next=await localAssets(); // Full containment and per-file SHA256 checks.
      if(closed)return;
      // Synchronous swap: requests see either complete build, never a partial read.
      assets.clear();for(const [name,asset]of next.assets)assets.set(name,asset);
      Object.assign(manifest,next.manifest);
    }catch{
      // A build may be in progress. Keep serving the previous verified build.
    }finally{busy=false;}
  },intervalMs);
  timer.unref();
  return()=>{closed=true;clearInterval(timer);};
}
