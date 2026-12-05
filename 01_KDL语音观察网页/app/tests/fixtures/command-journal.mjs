// Test-only committed storage. Production never falls back to this port.
import { createHash } from 'node:crypto';
import { canonicalCommand } from '../../frontend-pilot/src/services/command-journal.ts';
export function createMemoryCommandJournal(state = { rows: new Map(), tails: new Map(), commits: [] }) {
  const clone = value => structuredClone(value), terminal = row => ['confirmed','rejected'].includes(row.status);
  const guard = current => { if (!current()) throw Object.assign(Error('scope changed'), { name: 'AbortError', code: 'COMMAND_SCOPE_CHANGED' }); };
  return { state, async idle() { await Promise.allSettled([...state.tails.values()]); },
    async list(actorId, family) { return [...state.rows.values()].filter(row=>row.actorId===actorId&&(!family||row.family===family)).map(clone); },
    withOwner(owner,current,run) {
      const key=owner.syncScope??JSON.stringify([owner.actorId,owner.family,owner.resource]);
      const before=state.tails.get(key)??Promise.resolve();
      const task=before.catch(()=>{}).then(async()=>{guard(current);
        const own=row=>row.actorId===owner.actorId&&row.family===owner.family&&row.resource===owner.resource;
        const list=async()=>{guard(current);return [...state.rows.values()].filter(own).map(clone);};
        const update=async(entry,status,proof)=>{guard(current);if(state.failCommit?.(status,entry))throw Error('fictional journal commit failed');
          const row=state.rows.get(entry.id);if(!row||!own(row)||row.revision!==entry.revision)throw Error('journal CAS conflict');
          if(terminal(row)&&row.status!==status)throw Error('journal terminal');
          if(status==='attempted'&&row.policy!=='replay'&&row.status!=='prepared')throw Object.assign(Error('query only'),{code:'COMMAND_QUERY_ONLY'});
          const next={...row,status,revision:row.revision+1,...(proof===undefined?{}:{proof:clone(proof)})};state.rows.set(row.id,clone(next));state.commits.push({status,id:row.id});return clone(state.rows.get(row.id));};
        return run({owner,list,async find(slot){return(await list()).find(row=>row.slot===slot&&!terminal(row))??null;},
          async findOperation(operationId){return(await list()).find(row=>row.operationId===operationId)??null;},
          async prepare(input){guard(current);if(state.failPrepare)throw Error('fictional prepare failed');const rows=await list(),active=rows.find(row=>row.slot===input.slot&&!terminal(row));if(active)return active;
            const id=JSON.stringify([owner.actorId,input.operationId]),previous=state.rows.get(id);if(previous){if(canonicalCommand(previous.body)!==canonicalCommand(input.body))throw Object.assign(Error('operation reused'),{code:'COMMAND_OPERATION_REUSED'});return clone(previous);}
            const now='2026-10-16T12:00:00.000Z',row={...clone(input),...owner,id,status:'prepared',revision:0,createdAt:now,updatedAt:now,fingerprint:createHash('sha256').update(canonicalCommand(input)).digest('hex')};state.rows.set(id,clone(row));state.commits.push({status:'prepared',id});return clone(state.rows.get(id));},
          attempted:entry=>update(entry,'attempted'),unknown:(entry,proof)=>update(entry,'unknown',proof),confirm:(entry,proof)=>update(entry,'confirmed',proof),reject:(entry,proof)=>update(entry,'rejected',proof)});
      });state.tails.set(key,task);void task.finally(()=>{if(state.tails.get(key)===task)state.tails.delete(key);}).catch(()=>{});return task;
    }
  };
}
