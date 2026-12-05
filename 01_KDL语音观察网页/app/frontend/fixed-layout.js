/** Keep the demo within the visible viewport, including a shrinking soft keyboard. */
export function installFixedLayout(viewport) {
  let frame = 0;
  function fit() {
    frame = 0;
    if (document.documentElement.hasAttribute('data-m021-keyboard-modal')) return;
    const visible = window.visualViewport;
    document.documentElement.style.setProperty('--visible-height', `${visible?.height ?? innerHeight}px`);
    document.documentElement.style.setProperty('--visible-top', `${visible?.offsetTop ?? 0}px`);
    const home = viewport.querySelector('.home-shell');
    if (!home) return;
    const form = home.querySelector('.home-form');
    for (const density of ['normal', 'compact', 'tight']) {
      home.dataset.density = density;
      const children = [...form.children].filter(node => getComputedStyle(node).display !== 'none');
      const contentHeight = children.reduce((sum, node) => {
        const style = getComputedStyle(node);
        return sum + node.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
      }, 0);
      if (contentHeight <= form.clientHeight + 1) break;
    }
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(fit); }
  new ResizeObserver(schedule).observe(viewport);
  new MutationObserver(schedule).observe(viewport, { childList: true, characterData: true, subtree: true });
  window.visualViewport?.addEventListener('resize', schedule);
  window.visualViewport?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  schedule();
}
