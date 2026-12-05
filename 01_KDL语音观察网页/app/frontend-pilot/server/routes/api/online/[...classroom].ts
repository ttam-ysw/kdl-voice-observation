import { defineEventHandler } from 'h3';
import { executeOnlineClassroomRequest } from '../../../../../backend/core/online-classroom-service.mjs';
import { onlineRoute } from '../../../../../backend/core/online-classroom-api.mjs';
import { executeSelectionStream } from '../../../../../backend/core/selection-stream.mjs';
import { executeSharedMaterialRequest } from '../../../../../backend/core/shared-material-service.mjs';
import { executeInterviewRequest } from '../../../../../backend/core/interview-service.mjs';
import { executeEvidenceRequest } from '../../../../../backend/core/evidence-service.mjs';
import { executeGuidanceRequest } from '../../../../../backend/core/guidance-service.mjs';
import { getClassroomNitroContext, getSharedMaterialNitroContext, getInterviewNitroContext, getEvidenceNitroContext, getGuidanceNitroContext, rejectUnboundClassroomNitro } from '../../../../../backend/nitro/bridge.mjs';

// This endpoint owns the existing collection and collaboration routes. Authentication,
// raw-header checks, CSRF, byte limits and JSON parsing remain at the HTTPS edge.
export default defineEventHandler(async event => {
  const guidanceContext = getGuidanceNitroContext(event.node.req, event.node.res);
  if (guidanceContext) {
    try { await guidanceContext.send(200, executeGuidanceRequest(guidanceContext.ports, guidanceContext.request)); }
    catch (error) { await guidanceContext.onError(error); }
    return;
  }
  const evidenceContext = getEvidenceNitroContext(event.node.req, event.node.res);
  if (evidenceContext) {
    try { await evidenceContext.send(200, executeEvidenceRequest(evidenceContext.ports, evidenceContext.request)); }
    catch (error) { await evidenceContext.onError(error); }
    return;
  }
  const interviewContext = getInterviewNitroContext(event.node.req, event.node.res);
  if (interviewContext) {
    try {
      const value = await executeInterviewRequest(interviewContext.ports, interviewContext.request);
      if ('binary' in value) await interviewContext.sendBinary(value);
      else await interviewContext.send(200, value);
    } catch (error) { await interviewContext.onError(error); }
    return;
  }
  const materialContext = getSharedMaterialNitroContext(event.node.req, event.node.res);
  if (materialContext) {
    try {
      const value = executeSharedMaterialRequest(materialContext.ports, materialContext.request);
      if ('binary' in value) await materialContext.sendBinary(value);
      else await materialContext.send(200, value);
    } catch (error) { await materialContext.onError(error); }
    return;
  }
  const context = getClassroomNitroContext(event.node.req, event.node.res);
  if (!context) { rejectUnboundClassroomNitro(event.node.res); return; }
  try {
    if (onlineRoute(context.request.target, context.request.method) === 'selectionEvents') {
      if (!context.stream) throw Error('SELECTION_STREAM_PORT_MISSING');
      await executeSelectionStream(context.ports.store, context.request, context.stream); return;
    }
    const value = await executeOnlineClassroomRequest(context.ports, context.request);
    await context.send(200, value);
  } catch (error) { await context.onError(error); }
});
