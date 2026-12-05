import { defineEventHandler } from 'h3';
import { dispatchTgmdRequest } from '../../../../../backend/core/tgmd-api.mjs';
import { getTgmdNitroContext, rejectUnboundClassroomNitro } from '../../../../../backend/nitro/bridge.mjs';

// Authentication, CSRF, raw headers and byte limits are checked by the same
// HTTPS boundary as classroom requests. An unbound Nitro listener has no store.
export default defineEventHandler(async event => {
  const context = getTgmdNitroContext(event.node.req, event.node.res);
  if (!context) { rejectUnboundClassroomNitro(event.node.res); return; }
  try { await context.send(200, dispatchTgmdRequest(context.ports.store, context.request)); }
  catch (error) { await context.onError(error); }
});
