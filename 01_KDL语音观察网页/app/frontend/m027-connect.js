// Keep the pairing bootstrap independent of module loading and top-level await.
// The member capability exists only in this closure until an HttpOnly cookie is set.
(() => {
  'use strict';
  const status = document.getElementById('status');
  const help = document.getElementById('help');
  const retry = document.getElementById('retry');
  const timeoutMs = 10000;
  let token = '', busy = false, active = null, leaving = false;

  function show(message, detail, canRetry) {
    status.textContent = message;
    help.textContent = detail;
    retry.hidden = !canRetry;
    retry.disabled = busy;
  }

  // Never put the capability in query parameters, storage, a DOM node or an error.
  try {
    const params = new URLSearchParams(location.hash.slice(1));
    const members = params.getAll('member');
    if (members.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(members[0])) token = members[0];
    history.replaceState(null, '', location.pathname);
    if (members.length && !token) {
      show('配对信息不完整', '请重新扫描完整的课堂入口二维码。', false);
      return;
    }
  } catch {
    show('浏览器暂时无法建立连接', '请使用 Safari 普通标签页重新扫描课堂入口。', false);
    return;
  }

  function request(path, body) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      active = xhr;
      xhr.open(body === undefined ? 'GET' : 'POST', path, true);
      xhr.timeout = timeoutMs;
      xhr.setRequestHeader('x-kdl-request', '1');
      if (body !== undefined) xhr.setRequestHeader('content-type', 'application/json');
      const finish = () => { if (active === xhr) active = null; };
      xhr.onload = () => {
        finish();
        let value;
        try { value = JSON.parse(xhr.responseText); } catch { reject('response'); return; }
        if (xhr.status < 200 || xhr.status >= 300) { reject(xhr.status === 401 || xhr.status === 403 ? 'denied' : 'server'); return; }
        resolve(value);
      };
      xhr.ontimeout = () => { finish(); reject('timeout'); };
      xhr.onerror = () => { finish(); reject('network'); };
      xhr.onabort = () => { finish(); reject('cancelled'); };
      xhr.send(body === undefined ? null : JSON.stringify(body));
    });
  }

  async function connect() {
    if (busy || leaving) return;
    busy = true;
    let phase = 'pair';
    show(token ? '正在验证课堂入口…' : '正在检查登录状态…', '连接通常几秒内完成。', false);
    try {
      if (token) {
        const pair = await request('/m025-connect', { token });
        if (pair.ok !== true) throw 'response';
      }
      phase = 'session';
      show('正在确认登录状态…', '连接成功后自动进入智能工作台。', false);
      const session = await request('/api/fusion/session');
      if (typeof session.memberId !== 'string' || !session.memberId
          || typeof session.csrfToken !== 'string' || !/^[a-f0-9]{64}$/.test(session.csrfToken)) throw 'response';
      token = '';
      leaving = true;
      show('连接成功，正在打开工作台…', '', false);
      location.replace('/fusion-live.html');
    } catch (code) {
      if (leaving) return;
      if (code === 'timeout') show('连接超时', '请确认手机与电脑处于同一 Wi-Fi，再点「重新连接」。', true);
      else if (code === 'network') show('未能连接测试服务', '请检查同一 Wi-Fi、测试证书的完全信任，以及代理是否允许局域网连接，再重试。', true);
      else if (code === 'denied' && phase === 'pair') show('配对未通过', '请重新扫描当前课堂二维码；若仍失败，请把这条提示告诉开发者。', false);
      else if (code === 'denied') show(token ? '浏览器未保留登录状态' : '需要重新配对', token ? '请允许 Safari 保存本站 Cookie，再点「重新连接」。' : '请重新扫描当前课堂入口二维码。', !!token);
      else show('连接暂未完成', '测试服务未返回完整结果，请点「重新连接」。', true);
    } finally {
      busy = false;
      retry.disabled = false;
    }
  }

  retry.addEventListener('click', connect);
  window.addEventListener('pagehide', () => { leaving = true; token = ''; if (active) active.abort(); });
  // A restored page can check its cookie; an uncompleted pairing needs a fresh scan.
  window.addEventListener('pageshow', event => { if (event.persisted) { leaving = false; connect(); } });
  connect();
})();
