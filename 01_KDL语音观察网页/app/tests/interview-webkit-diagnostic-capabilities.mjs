import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
const {webkit}=require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output=resolve('evidence/interview-deep-20261024/webkit-capabilities');
await mkdir(output,{recursive:true});
const server=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><button id="start">start</button>');});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
let browser;
const report={engine:'Windows WebKit 26.5',boundary:'Not an iPhone or iOS 27 test',errors:[]};
try{
 browser=await webkit.launch({executablePath:'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe',headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 report.capabilities=await page.evaluate(async()=>({ua:navigator.userAgent,secure:isSecureContext,locks:!!navigator.locks,idb:!!indexedDB,MediaRecorder:typeof MediaRecorder,AudioContext:typeof AudioContext,AudioWorkletNode:typeof AudioWorkletNode,getUserMedia:!!navigator.mediaDevices?.getUserMedia,types:['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'].map(type=>[type,globalThis.MediaRecorder?.isTypeSupported(type)])}));
 try {await context.grantPermissions(['microphone']);report.microphonePermission='granted';}catch(error){report.microphonePermission=error.message;}
 report.capture=await page.evaluate(async()=>{
  try {const ac=new AudioContext();await ac.resume();const oscillator=ac.createOscillator(),sink=ac.createMediaStreamDestination();oscillator.connect(sink);oscillator.start();const type=['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));const rec=new MediaRecorder(sink.stream,{mimeType:type});const chunks=[];let error;rec.addEventListener('dataavailable',event=>chunks.push({bytes:event.data.size,type:event.data.type}));rec.addEventListener('error',event=>error=String(event.error));rec.start(2000);await new Promise(resolve=>setTimeout(resolve,8500));await new Promise(resolve=>{rec.addEventListener('stop',resolve,{once:true});rec.stop();});oscillator.stop();await ac.close();return {type,chunks,error};}catch(error){return {name:error.name,message:error.message,stack:error.stack};}
 });
}catch(error){report.failure=String(error.stack??error);process.exitCode=1;}
finally{await browser?.close();await new Promise(done=>server.close(done));await writeFile(output+'/report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
