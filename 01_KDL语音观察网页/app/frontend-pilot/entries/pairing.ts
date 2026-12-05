// One minimal security entry, compiled independently of Nuxt/Vue/Pinia.
// The capability lives only in this closure until exchanged for an HttpOnly cookie.
(() => {
  'use strict'
  let token = ''
  let entryError: 'browser' | 'malformed' | undefined
  try {
    const fragment = location.hash.slice(1)
    history.replaceState(null, '', location.pathname)
    const members = new URLSearchParams(fragment).getAll('member')
    if (members.length === 1 && members[0]?.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(members[0])) token = members[0]
    if (members.length && !token) entryError = 'malformed'
  } catch {
    entryError = 'browser'
  }

  const status = document.getElementById('status')
  const help = document.getElementById('help')
  const retry = document.getElementById('retry')
  if (!status || !help || !(retry instanceof HTMLButtonElement)) return
  const mode = document.documentElement.getAttribute('data-kdl-pairing')
  if (mode !== 'local-or-pair' && mode !== 'session-or-pair') return
  let busy = false
  let active: XMLHttpRequest | null = null
  let leaving = false

  function show(message: string, detail: string, canRetry: boolean) {
    if (!status || !help || !(retry instanceof HTMLButtonElement)) return
    status.textContent = message
    help.textContent = detail
    retry.hidden = !canRetry
    retry.disabled = busy
  }

  if (entryError) {
    show(entryError === 'malformed' ? '配对信息不完整' : '浏览器暂时无法建立连接',
      entryError === 'malformed' ? '请重新扫描完整的课堂入口二维码。' : '请使用普通浏览器标签页重新扫描课堂入口。', false)
    return
  }
  if (!token && mode === 'local-or-pair') {
    leaving = true
    location.replace('/app/')
    return
  }

  function request(path: string, body?: { token: string }): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      active = xhr
      xhr.open(body === undefined ? 'GET' : 'POST', path, true)
      xhr.timeout = 10000
      xhr.setRequestHeader('x-kdl-request', '1')
      if (body !== undefined) xhr.setRequestHeader('content-type', 'application/json')
      const finish = () => { if (active === xhr) active = null }
      xhr.onload = () => {
        finish()
        // Only an unavailable read-only legacy session probe can use the
        // collection-only endpoint. Pairing, denial and malformed success never retry.
        if (body === undefined && path === '/api/fusion/session' && (xhr.status === 404 || xhr.status === 503)) {
          reject('session-unavailable')
          return
        }
        let value: unknown
        try { value = JSON.parse(xhr.responseText) } catch { reject('response'); return }
        if (xhr.status < 200 || xhr.status >= 300) { reject(xhr.status === 401 || xhr.status === 403 ? 'denied' : 'server'); return }
        resolve(value)
      }
      xhr.ontimeout = () => { finish(); reject('timeout') }
      xhr.onerror = () => { finish(); reject('network') }
      xhr.onabort = () => { finish(); reject('cancelled') }
      xhr.send(body === undefined ? null : JSON.stringify(body))
    })
  }

  function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  }

  async function connect() {
    if (busy || leaving) return
    busy = true
    let phase: 'pair' | 'session' = 'pair'
    show(token ? '正在验证课堂入口…' : '正在检查登录状态…', '连接通常几秒内完成。', false)
    try {
      if (token) {
        const pair = await request('/m025-connect', { token })
        if (!record(pair) || pair.ok !== true) throw 'response'
      }
      if (leaving) return
      phase = 'session'
      show('正在确认登录状态…', '连接成功后自动进入智能工作台。', false)
      const session = await request('/api/fusion/session').catch(async code => {
        if (code !== 'session-unavailable') throw code
        const online = await request('/api/online/session')
        if (!record(online) || online.protocol !== 'kdl.online.v1' || !record(online.member)
          || typeof online.member.id !== 'string' || !online.member.id
          || typeof online.csrfToken !== 'string' || !/^[a-f0-9]{64}$/.test(online.csrfToken)) throw 'response'
        // The established endpoints use different DTOs; normalize only inside
        // this minimal entry, without changing either public response shape.
        return { memberId: online.member.id, csrfToken: online.csrfToken }
      })
      if (!record(session) || typeof session.memberId !== 'string' || !session.memberId
        || typeof session.csrfToken !== 'string' || session.csrfToken.length !== 64
        || !/^[a-f0-9]{64}$/.test(session.csrfToken)) throw 'response'
      if (leaving) return
      token = ''
      leaving = true
      show('连接成功，正在打开工作台…', '', false)
      location.replace('/app/')
    } catch (code) {
      if (leaving) return
      if (code === 'timeout') show('连接超时', '请检查网络，再点「重新连接」。', true)
      else if (code === 'network') show('未能连接课堂服务', '请检查网络、测试证书及代理设置后重试。', true)
      else if (code === 'denied' && phase === 'pair') show('配对未通过', '请重新扫描当前课堂二维码。', false)
      else if (code === 'denied' && !token) {
        leaving = true
        location.replace('/app/')
      }
      else if (code === 'denied') show('浏览器未保留登录状态',
        '请允许浏览器保存本站 Cookie，再点「重新连接」。', true)
      else show('连接暂未完成', '课堂服务未返回完整结果，请点「重新连接」。', true)
    } finally {
      busy = false
      if (retry instanceof HTMLButtonElement) retry.disabled = false
    }
  }

  retry.addEventListener('click', () => { void connect() })
  window.addEventListener('pagehide', () => { leaving = true; token = ''; active?.abort() })
  window.addEventListener('pageshow', event => { if (event.persisted) { leaving = false; void connect() } })
  void connect()
})()
