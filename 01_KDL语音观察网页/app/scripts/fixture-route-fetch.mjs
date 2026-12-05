/** Node-side interception used only by fictional loopback fault tests. Chrome
 * trusts the fixture's leaf SPKI; this separate API relay has its own TLS client. */
export async function fetchFixtureRoute(route, origin, headers) {
  const request = route.request(), expected = new URL(origin), actual = new URL(request.url());
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(expected.hostname) || actual.origin !== expected.origin)
    throw Error('FIXTURE_ROUTE_REQUIRES_EXACT_LOOPBACK_ORIGIN');
  try {
    return await request.frame().page().context().request.fetch(request, {
      headers, ignoreHTTPSErrors: true, maxRedirects: 0, maxRetries: 0,
    });
  } catch (error) {
    // Playwright's full call log includes Cookie/CSRF headers. Keep only the
    // non-sensitive failure category in public evidence.
    const firstLine = String(error?.message ?? error).split(/\r?\n/, 1)[0];
    throw Error('FIXTURE_ROUTE_FETCH_FAILED: ' + firstLine);
  }
}
