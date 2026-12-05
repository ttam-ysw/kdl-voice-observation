import {spawnSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(import.meta.dirname,'..');const known=resolve(root,'../deployment/shanghai/known_hosts');
const r=spawnSync('ssh.exe',['-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+known,'root@YOUR_SHANGHAI_SERVER_IP','cat /var/lib/kdl-fitness/access.json'],{encoding:'utf8',timeout:20000,windowsHide:true});
if(r.status!==0)throw Error('PRIVATE_ENTRY_READ_FAILED');const cfg=JSON.parse(r.stdout);if(cfg.origin!=='https://kdl-observe.cn'||!/^[A-Za-z0-9_-]{43}$/.test(cfg.token))throw Error('ENTRY_INVALID');
await mkdir(join(root,'.private'),{recursive:true});await writeFile(join(root,'.private/access-live.json'),JSON.stringify({origin:cfg.origin,token:cfg.token}),{mode:0o600});console.log(JSON.stringify({status:'PRIVATE_ENTRY_SAVED_FOR_TEST',secretPrinted:false}));
