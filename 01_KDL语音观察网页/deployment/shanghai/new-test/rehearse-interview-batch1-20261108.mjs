// Read the private backup with both sealed cores, without any provider or executor.
import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lstat} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
const [apiArg,directoryArg]=process.argv.slice(2),api=resolve(apiArg),directory=resolve(directoryArg);
assert(directory.startsWith('/root/kdl-preview-updates/')&&directory.endsWith(sep+'rehearsal-data'));
assert(!(await lstat(directory)).isSymbolicLink());
globalThis.fetch=()=>{throw Error('REHEARSAL_NETWORK_FORBIDDEN');};
const load=p=>import(pathToFileURL(resolve(api,p)).href);
const {openMembers}=await load('backend/m025-members.mjs');
const {openOnlineClassroomStore}=await load('backend/m028-online-store.mjs');
const {openInterviewStore}=await load('backend/core/interview-store.mjs');
const members=openMembers(directory),online=openOnlineClassroomStore({directory,members});
const store=openInterviewStore({directory,onlineClassrooms:online,executionRole:'enqueue-only',admission:()=>false,canClaim:()=>false});
const db=new DatabaseSync(resolve(directory,'online-interviews.sqlite'),{readOnly:true});
let readable=0,unavailable=0,bytes=0;
try{
 for(const row of db.prepare('SELECT id,class_id,author_id FROM interviews').all()){
  try{const detail=store.interview(row.author_id,row.class_id,row.id);readable++;
   for(const c of detail.chunks.filter(c=>c.audioReady)){const value=store.audio(row.author_id,row.class_id,row.id,c.id);assert(value.bytes.byteLength>0);bytes+=value.bytes.byteLength;}
  }catch(e){if(['ONLINE_INTERVIEW_FORBIDDEN','ONLINE_INTERVIEW_NOT_FOUND'].includes(e.code))unavailable++;else throw e;}
 }
 await store.idle();
 console.log(JSON.stringify({ok:true,readable,unavailable,audioBytesRead:bytes,cloudCalls:0}));
}finally{db.close();store.close();online.close();}
