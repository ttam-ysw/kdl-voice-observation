// Public registration details supplied by the website owner; contains no credentials.
export const registration = Object.freeze({
  hostname: 'kdl-observe.cn',
  icpNumber: '苏ICP备2026067891号-1',
  icpUrl: 'https://beian.miit.gov.cn/',
  policeNumber: '苏公网安备32041202004240号',
  policeUrl: 'https://beian.mps.gov.cn/#/query/webSearch?code=32041202004240',
});

/** @param {unknown} value */
const escape = value => String(value).replace(/[&<>"']/g, char => (/** @type {Record<string, string>} */ ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}))[char]);
export const registrationMarkup = `<footer class="site-registration" aria-label="网站备案信息">
  ${registration.icpNumber ? `<a class="site-registration__link" href="${registration.icpUrl}" target="_blank" rel="noopener noreferrer" title="工信部备案查询（新窗口打开）">${escape(registration.icpNumber)}</a>` : ''}
  <a class="site-registration__link" href="${registration.policeUrl}" target="_blank" rel="noopener noreferrer" title="公安备案查询（新窗口打开）"><img src="/assets/filing-icon.png" width="18" height="20" alt="" aria-hidden="true"><span>${registration.policeNumber}</span></a>
</footer>`;

/** @param {unknown} origin */
export function registrationForOrigin(origin) {
  // Retain URL's existing conversion/rejection behavior for non-string callers.
  try { return new URL(/** @type {string} */ (origin)).hostname === registration.hostname ? registrationMarkup : ''; }
  catch { return ''; }
}
