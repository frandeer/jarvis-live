// Only the widget's small loopback API is available here. The extension never
// forwards favorites, user-entered paths or URLs to the Mac.
const access = {origins:['http://127.0.0.1/*']};
const appId = /^(?:app-[0-9a-f]{20}|finder|safari|calculator|calendar|notes|music)$/;
const offline = '이 Mac에서 Start AION.command를 실행한 후 다시 시도하세요.';

export function createMacClient({page = location, permissions = globalThis.chrome?.permissions, send = fetch} = {}) {
  const extension = page.protocol === 'chrome-extension:';
  const local = page.protocol === 'http:' && ['127.0.0.1','localhost'].includes(page.hostname);
  const base = local ? page.origin : 'http://127.0.0.1:4317';
  async function hasAccess() {
    if (!extension) return local;
    try { return !!(await permissions?.contains(access)); } catch { return false; }
  }
  async function requestAccess() {
    if (!extension) return local;
    try { return !!(await permissions?.request(access)); } catch { return false; }
  }
  async function request(route, id) {
    if ((route === 'icon' || route === 'open') && (typeof id !== 'string' || !appId.test(id))) {
      throw new Error('앱 목록에서 다시 선택하세요.');
    }
    if (!await hasAccess()) throw Object.assign(new Error('Mac 연결 권한을 확인하세요.'), {code:'ACCESS'});
    const url = base + '/api/dawn/' + route + (id ? '/' + id : '');
    const timeout = route === 'status' ? 4000 : route === 'apps' ? 30000 : 15000;
    let response;
    try {
      response = await send(url, {
        method:'POST', headers:{'X-Aion-Control':'1'}, cache:'no-store',
        credentials:'omit', redirect:'error', signal:AbortSignal.timeout(timeout),
      });
    } catch { throw new Error(offline); }
    if (response.status === 403) throw new Error('이 확장을 JARVIS에서 허용한 폴더에서 열어 주세요.');
    if (!response.ok) {
      if (route === 'open') throw new Error('앱을 열지 못했습니다. 목록을 확인해 주세요.');
      throw new Error(response.status === 404 ? 'JARVIS 서버를 업데이트한 후 다시 실행하세요.' : 'Mac 정보를 불러오지 못했습니다.');
    }
    const type = response.headers.get('content-type')?.split(';')[0];
    if (route === 'icon' && type === 'image/png') return URL.createObjectURL(await response.blob());
    if (type !== 'application/json' || route === 'icon') throw new Error('JARVIS 응답을 확인할 수 없습니다.');
    const result = await response.json();
    if (route === 'open' && result?.ok !== true) throw new Error('앱을 열지 못했습니다.');
    return result;
  }
  return {
    home: base + '/?design=dawn', hasAccess, requestAccess,
    status: () => request('status'), apps: () => request('apps'),
    icon: id => request('icon', id), open: id => request('open', id),
  };
}
