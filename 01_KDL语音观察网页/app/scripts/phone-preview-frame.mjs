// Preview-only outer canvas. The app keeps a real 390 x 844 iframe viewport,
// including its dialogs, fixed controls and microphone permission boundary.
export function phonePreviewHtml(role) {
  const label = role === 'administrator' ? '管理端' : '观察端';
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KDL · ${label}｜手机演示</title><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{background:#e9eef0;font-family:system-ui,"Microsoft YaHei",sans-serif;color:#344654}
.device{position:absolute;left:50%;top:50%;width:406px;height:860px;transform:translate(-50%,-50%) scale(var(--scale,1));transform-origin:center;display:flex;flex-direction:column}
.label{position:absolute;top:-42px;left:0;width:100%;height:30px;display:flex;align-items:center;justify-content:space-between;padding:0 8px;font-size:13px}.label strong{color:${role === 'administrator' ? '#155eef' : '#248641'}}
.phone{width:406px;height:860px;flex:none;padding:5px;border:3px solid #344654;border-radius:30px;background:#fff;box-shadow:0 20px 60px #253b5320}
iframe{display:block;width:390px;height:844px;border:0;border-radius:22px;background:#f7f8f6}
</style><main class="device" data-testid="preview-device"><div class="label"><strong>KDL · ${label}</strong><span>手机界面 · 390 × 844</span></div><div class="phone" data-testid="preview-phone"><iframe name="kdl-phone" title="${label}手机界面" allow="microphone" src="about:blank"></iframe></div></main>
<script>function fit(){document.documentElement.style.setProperty('--scale',Math.min(1,(innerWidth-32)/406,(innerHeight-32)/944))}addEventListener('resize',fit);fit()</script></html>`;
}

/** Top-level Nuxt preview. No iframe or weakening of frame/CSP policy. */
export function installNuxtPhonePreview(role) {
  function fit() {
    const root = document.documentElement;
    if (!root) return;
    root.dataset.kdlPreview = role === 'administrator' ? 'administrator' : 'observer';
    root.style.setProperty('--kdl-viewport-width', '390px');
    root.style.setProperty('--kdl-viewport-height', '844px');
    root.style.setProperty('--kdl-preview-scale', String(Math.min(1, (innerWidth - 32) / 406, (innerHeight - 32) / 944)));
    const label = document.querySelector('[data-preview-role]');
    if (label) label.textContent = 'KDL · ' + (role === 'administrator' ? '管理端' : '观察端');
  }
  addEventListener('resize', fit);
  addEventListener('DOMContentLoaded', () => {
    fit();
    const observer = new MutationObserver(() => { if (document.querySelector('[data-preview-role]')) { fit(); observer.disconnect(); } });
    if (!document.querySelector('[data-preview-role]')) observer.observe(document.documentElement, { childList: true, subtree: true });
  }, { once: true });
  fit();
}
