import { defineEventHandler } from 'h3';
import { executeAsrRequest } from '../../../backend/core/asr-service.mjs';
import { AsrError } from '../../../backend/core/asr-contract.mjs';
import { getAsrNitroContext, rejectUnboundClassroomNitro } from '../../../backend/nitro/bridge.mjs';

// The existing ASR host owns admission, the one manager, body reading and grants.
// Only an explicitly bound request can reach this business service.
export default defineEventHandler(async event => {
  const context = getAsrNitroContext(event.node.req, event.node.res);
  if (!context) { rejectUnboundClassroomNitro(event.node.res); return; }
  try { await context.send(executeAsrRequest(context.ports, context.request)); }
  catch (error) {
    // The bundled contract and original host have distinct class identities.
    // Map only this bundle's known errors through the private capability; host
    // manager errors retain their original instance and safe error handling.
    if (error instanceof AsrError) await context.onAsrError({ code: error.code, outcome: error.outcome });
    else await context.onError(error);
  }
});
