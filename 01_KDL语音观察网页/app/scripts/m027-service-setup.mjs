// Local credential handoff. Never writes credentials or includes them in URLs/logs.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { appRoot } from './files.mjs';

const configuration = JSON.parse(await readFile(process.env.KDL_M027_SETUP_CONFIG, 'utf8'));
const dir = resolve(configuration.outputDirectory); await mkdir(dir, { recursive: true });
const port = configuration.port ?? 4239;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('INVALID_SETUP_PORT');
const origin = `http://127.0.0.1:${port}`, nonce = configuration.nonce || randomBytes(24).toString('hex');
if (!/^[a-f0-9]{48}$/.test(nonce)) throw Error('INVALID_SETUP_PATH');
let child, starting = false, ready = false, status = '等待在本机填写服务密钥';
let modelCap=20,modelUsdCap=1;try{const saved=JSON.parse(await readFile(join(dir,'model-authorization.json'),'utf8'));modelCap=saved.maxCalls;modelUsdCap=saved.maxUsd;}catch{}
let asrQuota='20 条转写';try{const saved=JSON.parse(await readFile(join(dir,'asr-authorization.json'),'utf8'));asrQuota=saved.unlimited===true&&saved.maxCalls===null?'语音转写不限次数（原授权有效期内）':`${saved.maxCalls} 条转写`;}catch{}
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL 服务接入</title><link rel="stylesheet" href="/${nonce}/style.css"><main><h1>连接语音与分析服务</h1><p>密钥仅交给本机服务进程，不写入项目、地址或日志。本轮用于虚构课堂测试。</p><form><label>豆包语音 API Key<input name="asr" type="password" autocomplete="off" required minlength="20" maxlength="256"></label><label>DeepSeek API Key<input name="deepseek" type="password" autocomplete="off" required minlength="20" maxlength="256"></label><label>JEV / TypeSafe API Key<input name="jev" type="password" autocomplete="off" required minlength="20" maxlength="4096"></label><p>本批 ${asrQuota}；累计上限 ${modelCap/2} 条分析（${modelCap} 次模型请求，每条分别调用 DeepSeek 和 JEV），模型费用预留累计上限 ${modelUsdCap} 美元，无自动重试；既有用量不会重置。只处理启用后新建的虚构课堂。</p><button>连接服务</button><p role="status"></p></form></main><script src="/${nonce}/app.js"></script></html>`;
const script = `const form=document.querySelector('form'),note=document.querySelector('[role=status]');form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button');b.disabled=true;note.textContent='正在连接…';try{const r=await fetch('./connect',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});const j=await r.json();note.textContent=j.message;if(r.ok)form.reset();}catch{note.textContent='本机服务暂不可用，请重试。';}finally{b.disabled=false;}};setInterval(async()=>{try{const r=await fetch('./status');const j=await r.json();if(j.ready)note.textContent=j.message;}catch{}},2000);`;
function send(res, code, content, type = 'application/json') {
  res.writeHead(code, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store',
    'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'" });
  res.end(typeof content === 'string' ? content : JSON.stringify(content));
}
const server = createServer(async (req, res) => {
  if (req.headers.host !== `127.0.0.1:${port}` || !req.url.startsWith(`/${nonce}/`)) return send(res, 404, {});
  const route = req.url.slice(nonce.length + 2);
  if (req.method === 'GET') {
    if (!route) return send(res, 200, page, 'text/html');
    if (route === 'app.js') return send(res, 200, script, 'text/javascript');
    if (route === 'style.css') return send(res, 200, 'body{font:16px system-ui;background:#f7f8f6;color:#18232d;margin:0}main{max-width:480px;margin:32px auto;padding:24px}p{line-height:1.7;color:#52606d;font-size:14px}label{display:block;margin:20px 0}input{display:block;width:100%;box-sizing:border-box;padding:12px;margin-top:8px;border:1px solid #dce1e5;border-radius:12px}button{padding:14px 28px;border:0;border-radius:14px;background:#155eef;color:white;font:inherit}', 'text/css');
    if (route === 'status') return send(res, 200, { ready, message: status });
  }
  if (route !== 'connect' || req.method !== 'POST') return send(res, 404, {});
  if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json'
      || req.headers['sec-fetch-site'] !== 'same-origin') return send(res, 403, { message: '仅接受本机页面提交。' });
  if (starting || ready) return send(res, 409, { message: '服务已连接或正在连接。' });
  try {
    let body = ''; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 8192) throw Error(); }
    const keys = JSON.parse(body); body = '';
    if (Object.keys(keys).sort().join(',') !== 'asr,deepseek,jev' || Object.values(keys).some(v => typeof v !== 'string' || !/^[A-Za-z0-9._~+/=-]{20,4096}$/.test(v))) return send(res, 400, { message: '请核对三个服务的 API Key 格式。' });
    starting = true;
    const at = Date.now(), expiry = at + 24 * 60 * 60 * 1000;
    const asrPath = join(dir, 'asr-authorization.json'), modelPath = join(dir, 'model-authorization.json');
    // Reloading code reuses this session's authorization and consumed budget.
    const ensureAuthorization=async(path,value)=>{try{await writeFile(path,JSON.stringify(value),{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;const saved=JSON.parse(await readFile(path,'utf8'));if(saved.schema!==value.schema||saved.authorized!==true||saved.dataClass!=='fictional')throw Error('INVALID_EXISTING_AUTHORIZATION');}};
    await ensureAuthorization(asrPath, { schema: 'kdl.m027.asr-authorization.v1', authorized: true, dataClass: 'fictional', maxCalls: 20, notBefore: new Date(at).toISOString(), expiresAt: new Date(expiry).toISOString() });
    await ensureAuthorization(modelPath, { schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef: 'user-20260929-mobile-code-integration', maxCalls: 20, maxUsd: 1, notBefore: at / 1000, expiresAt: expiry / 1000 });
    const env = { ...process.env, ...configuration.environment, KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao',
      KDL_ASR_MODEL: 'doubao-recording-file-recognition-2.0', KDL_ASR_AUDIO_MODE: 'wav', KDL_ASR_HOTWORDS_ENABLE: '1',
      KDL_DOUBAO_BOOSTING_TABLE_ID: 'd1d5d621-84ca-4eaa-a1ad-b3a632f88eb3',
      KDL_ASR_CLIENT_TOKEN: randomBytes(32).toString('hex'), KDL_DOUBAO_API_KEY: keys.asr,
      KDL_FUSION_DEEPSEEK_KEY: keys.deepseek, KDL_FUSION_JEV_KEY: keys.jev,
      KDL_M027_ASR_AUTH_FILE: asrPath, KDL_FUSION_LIVE_AUTH_FILE: modelPath };
    for (const key of Object.keys(keys)) keys[key] = '';
    // The configured preview process belongs to this setup session; preserve the same state directory.
    if (configuration.previewPid) {
      await new Promise(done => { const stop = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-Command', '$p=Get-CimInstance Win32_Process -Filter \"ProcessId = '+Number(configuration.previewPid)+'\"; if($p.CommandLine -match \"start-m027-lan-rehearsal[.]mjs\") { taskkill.exe /PID '+Number(configuration.previewPid)+' /T /F | Out-Null }'], { windowsHide: true, stdio: 'ignore' }); stop.once('exit', done); });
    }
    child = spawn(process.execPath, [join(appRoot, 'scripts/start-m027-lan-rehearsal.mjs')], { cwd: appRoot, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const name of ['KDL_DOUBAO_API_KEY', 'KDL_FUSION_DEEPSEEK_KEY', 'KDL_FUSION_JEV_KEY']) delete env[name];
    let startup = '';
    child.stdout.on('data', async chunk => {
      startup += chunk.toString();
      if (startup.includes('\n')) {
        try { const info = JSON.parse(startup.trim()); ready = info.asrEnabled && info.modelCallsEnabled;
          status = ready ? '本机服务已连接。请重新打开课堂入口，新建虚构课堂开始测试。' : '服务已启动，请检查配置。';
          await writeFile(join(dir, 'runtime-private.json'), JSON.stringify(info));
        } catch {} startup = '';
      }
    });
    child.stderr.on('data', () => { status = '服务启动遇到问题，输入的密钥未写入日志。'; });
    child.on('exit', () => { ready = false; status = '本机服务已停止。'; });
    send(res, 200, { message: '密钥已交给本机服务，正在启动。' });
  } catch { send(res, 500, { message: '本机配置未完成，请联系当前 Codex 任务检查。' }); }
  finally { starting = false; }
});
await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); });
await writeFile(join(dir, 'setup-private.json'), JSON.stringify({ url: `${origin}/${nonce}/`, pid: process.pid }));
console.log(JSON.stringify({ ready: true, localOnly: true, port }));
