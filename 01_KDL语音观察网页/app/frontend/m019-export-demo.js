import { createM019ExportPage } from './m019-export-page.js';
export function createM019ExportDemo({scenario='ready',onChange}={}){
 let phase=scenario==='confirming'?'ready':scenario;
 const current=()=>({phase,planHash:'fictional-plan',objects:[{key:'fictional-audio'},{key:'fictional-temp'},{key:'fictional-zip'}],totalBytes:120000,deletedAt:'2026-09-10T08:00:00.000Z',blockedCode:'CLEANUP_CONFIRMATION_REQUIRED'});
 const cleanup={async inspect(id,{userRequested}={}){if(userRequested&&['unknown','conflict'].includes(phase))phase='ready';return current();},async preview(){phase='ready';return current();},async remove(){await new Promise(r=>setTimeout(r,600));phase='deleted';return current();}};
 const delivered=()=>({phase:'handed-off',operationId:'fictional-export',packageComplete:true,fileName:'虚构ZIP'});
 const exports={async inspect(){return delivered();},async prepare(){return delivered();},async markHandedOff(){return delivered();}};
 const confirmation=()=>({phase:scenario==='locked'?'ready':'confirmed',confirmedAt:'2026-09-10T07:00:00.000Z',cleanupReminderAt:'2026-09-17T07:00:00.000Z',reminderStatus:'not_due'});
 const page=createM019ExportPage({cleanup,confirmations:{async inspect(){return confirmation();},async confirm(){return confirmation();}},session:{id:'fictional',observer:'虚构观察员',target:'虚构蓝3',recordCount:3,activeRecordCount:2,pendingCount:0},ledgerExports:exports,audioExports:exports,deliver(){},onChange});
 setTimeout(()=>{page.element.querySelector('[data-testid="export-continue"]')?.click();if(scenario==='confirming')page.element.querySelector('[data-testid="cleanup-preview"]')?.click();},20);
 return page;
}
