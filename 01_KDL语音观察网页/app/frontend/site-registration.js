// Explicit build marker keeps this filing attached to its own deployed website.
export function createSiteRegistration() {
  if (!document.documentElement.dataset.siteRegistration) return null;
  const template = document.getElementById('site-registration-template');
  if (!template) return null;
  const footer = template.content.firstElementChild.cloneNode(true);
  footer.querySelector('img').src = new URL('./assets/filing-icon.png', import.meta.url).href;
  return footer;
}
