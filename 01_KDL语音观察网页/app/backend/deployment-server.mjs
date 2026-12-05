import { createM014IphoneServer, checkPhoneBoundary } from './m014-iphone.mjs';
import { fail } from './asr/contract.mjs';

// All application listeners remain loopback-only. A later TCP passthrough edge
// may carry TLS to this listener; no HTTP forwarding header grants authority.
/** @param {import('./types/deployment-transport.ts').DeploymentServerOptions} options
 * @returns {Promise<import('./types/deployment-transport.ts').DeploymentTransportRuntime>} */
export async function createDeploymentServer({ origin, bindAddress = '127.0.0.1', persistentPairing, ...options }) {
  if (bindAddress !== '127.0.0.1') throw Error('DEPLOYMENT_LOOPBACK_REQUIRED');
  if (origin !== undefined) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || url.username || url.password)
      throw Error('DEPLOYMENT_ORIGIN_INVALID');
  }
  const boundary = { mask: -1, subnet: 0x7f000001 };
  return createM014IphoneServer({ ...options, transportPolicy: {
    origin, bindAddress, persistentPairing,
    headers: { 'X-KDL-Transport': persistentPairing ? 'M024-controlled-HTTPS' : 'M023-private-HTTPS', 'Strict-Transport-Security': 'max-age=31536000' },
    checkBoundary(req, expectedOrigin) {
      checkPhoneBoundary(req, expectedOrigin, boundary);
      if (Object.keys(req.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-')))
        fail('INVALID_HEADERS');
    },
  } });
}
