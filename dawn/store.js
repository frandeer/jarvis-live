const KEY = 'dawn-data-v1';
const DB_NAME = 'dawn-sync-handles-v1';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'folder';
const FILENAME = 'dawn-favorites.json';
const MISSING = 'missing';
const MAX_FILE_BYTES = 16 * 1024 * 1024;

// Reject malformed imports rather than silently discarding or repairing records.
function validText(value, limit) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f]/u.test(value);
}
function onlyKeys(value, allowed) { return Object.keys(value).every(key => allowed.includes(key)); }
function dataValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !onlyKeys(value, ['links', 'city', 'groups']) || !Array.isArray(value.links) || value.links.length > 1000) return null;
  const links = [];
  for (const link of value.links) {
    if (!link || typeof link !== 'object' || Array.isArray(link) || !onlyKeys(link, ['title', 'url', 'group']) || !validText(link.title, 256) || !validText(link.url, 4096)) return null;
    let url;
    try { url = new URL(link.url.trim()); } catch { return null; }
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.href.length > 4096) return null;
    const entry = { title: link.title.trim(), url: url.href };
    if (link.group !== undefined) {
      if (!validText(link.group, 120)) return null;
      entry.group = link.group.trim();
    }
    links.push(entry);
  }
  let city = null;
  if (value.city !== null && value.city !== undefined) {
    const input = value.city;
    if (!input || typeof input !== 'object' || Array.isArray(input) || !onlyKeys(input, ['name', 'latitude', 'longitude', 'region']) || !validText(input.name, 200)
      || typeof input.latitude !== 'number' || !Number.isFinite(input.latitude) || Math.abs(input.latitude) > 90
      || typeof input.longitude !== 'number' || !Number.isFinite(input.longitude) || Math.abs(input.longitude) > 180) return null;
    city = { name: input.name.trim(), latitude: input.latitude, longitude: input.longitude };
    if (input.region !== undefined) {
      if (!validText(input.region, 200)) return null;
      city.region = input.region.trim();
    }
  }
  const result = { links, city };
  if (value.groups !== undefined) {
    if (!Array.isArray(value.groups) || value.groups.length > 500) return null;
    const groups = [];
    for (const group of value.groups) {
      if (!validText(group, 120) || groups.includes(group.trim())) return null;
      groups.push(group.trim());
    }
    result.groups = groups;
  }
  return result;
}
function clone(value) { return value === null ? null : JSON.parse(JSON.stringify(value)); }
async function fingerprint(data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
function emptyRecord() { return { version: 1, data: null, base: null, pending: false }; }
function parseRecord(value) {
  if (value === undefined || value === null) return emptyRecord();
  if (!value || typeof value !== 'object' || value.version !== 1 || !('data' in value)) throw new Error('INVALID_LOCAL');
  const data = value.data === null ? null : dataValue(value.data);
  if (value.data !== null && !data) throw new Error('INVALID_LOCAL');
  const base = value.base === MISSING || (typeof value.base === 'string' && /^[a-f0-9]{64}$/u.test(value.base)) ? value.base : null;
  return { version: 1, data, base, pending: value.pending === true };
}
function extensionStorage() {
  return globalThis.chrome?.runtime?.id && globalThis.chrome?.storage?.local ? globalThis.chrome.storage.local : null;
}
async function readRecord() {
  const ext = extensionStorage();
  const value = ext ? (await ext.get(KEY))[KEY] : JSON.parse(globalThis.localStorage.getItem(KEY) || 'null');
  return parseRecord(value);
}
async function writeRecord(record) {
  const ext = extensionStorage();
  if (ext) await ext.set({ [KEY]: record });
  else globalThis.localStorage.setItem(KEY, JSON.stringify(record));
}

/** Local-only browser storage, with an optional user-selected sync folder. */
export function createStore(onChange = () => {}) {
  let database, folder = null, conflict = null, lastWritten = null, listening = true;
  let observedData;
  let queue = Promise.resolve();
  const run = operation => {
    // Same-origin tabs share local data and the selected handle; serialize their
    // read/compare/write sequences where the browser supports Web Locks.
    const locked = () => globalThis.navigator?.locks?.request
      ? globalThis.navigator.locks.request('dawn-storage-v1', { mode: 'exclusive' }, operation)
      : operation();
    const next = queue.then(locked, locked);
    queue = next.catch(() => {});
    return next;
  };
  const result = (data, mode, message, extra = {}) => {
    observedData = JSON.stringify(data);
    return { data: clone(data), mode, message, ...extra };
  };
  const persist = async record => {
    lastWritten = JSON.stringify(record);
    await writeRecord(record);
  };

  function openDatabase() {
    if (!database) database = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const request = globalThis.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(HANDLE_STORE)) request.result.createObjectStore(HANDLE_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB error'));
      request.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    return database;
  }
  async function handleOperation(mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(HANDLE_STORE, mode);
      const request = action(transaction.objectStore(HANDLE_STORE));
      let value;
      request.onsuccess = () => { value = request.result; };
      request.onerror = () => reject(request.error || new Error('Handle storage error'));
      transaction.oncomplete = () => resolve(value);
      transaction.onerror = () => reject(transaction.error || new Error('Handle storage error'));
      transaction.onabort = () => reject(transaction.error || new Error('Handle storage aborted'));
    });
  }
  const readHandle = () => handleOperation('readonly', store => store.get(HANDLE_KEY));
  const writeHandle = handle => handleOperation('readwrite', store => store.put(handle, HANDLE_KEY));
  const deleteHandle = () => handleOperation('readwrite', store => store.delete(HANDLE_KEY));

  async function readRemote(handle) {
    let fileHandle;
    try { fileHandle = await handle.getFileHandle(FILENAME); }
    catch (error) { if (error?.name === 'NotFoundError') return { hash: MISSING, data: null }; throw error; }
    const file = await fileHandle.getFile();
    if (file.size > MAX_FILE_BYTES) throw new Error('INVALID_FILE');
    let parsed;
    try { parsed = JSON.parse(await file.text()); } catch { throw new Error('INVALID_FILE'); }
    const data = dataValue(parsed);
    if (!data) throw new Error('INVALID_FILE');
    return { data, hash: await fingerprint(data), fileHandle };
  }
  function fail(data, error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return result(data, 'permission', '동기화 폴더 권한이 필요합니다. 연결 버튼을 눌러 주세요.');
    if (error?.message === 'INVALID_FILE') return result(data, 'error', '동기화 파일이 올바르지 않아 변경하지 않았습니다.');
    if (error?.message === 'INVALID_LOCAL') return result(data, 'error', '브라우저에 저장된 데이터가 올바르지 않아 변경하지 않았습니다.');
    return result(data, 'error', '저장소를 읽거나 쓰지 못했습니다. 로컬 데이터는 가능한 경우 보존됩니다.');
  }
  async function permission(handle) {
    return typeof handle.queryPermission === 'function' && await handle.queryPermission({ mode: 'readwrite' }) === 'granted';
  }
  function conflicting(record, remote, message = '이 기기와 동기화 파일이 모두 변경되어 선택이 필요합니다.') {
    conflict = { hash: remote.hash };
    return result(record.data, 'conflict', message, { remoteData: clone(remote.data) });
  }
  async function writeRemote(handle, data, expected) {
    const current = await readRemote(handle);
    if (current.hash !== expected) return { changed: current };
    let fileHandle = current.fileHandle;
    if (!fileHandle) {
      fileHandle = await handle.getFileHandle(FILENAME, { create: true });
      // A file that appeared during selection must never be blindly replaced.
      const created = await fileHandle.getFile();
      if (created.size !== 0) return { changed: await readRemote(handle) };
    }
    const stream = await fileHandle.createWritable();
    try {
      // Recheck after opening the writable stream; File System Access has no CAS.
      if (expected !== MISSING && (await readRemote(handle)).hash !== expected) {
        await stream.abort();
        return { changed: await readRemote(handle) };
      }
      await stream.write(JSON.stringify(data, null, 2));
      await stream.close();
    } catch (error) {
      try { await stream.abort(); } catch { /* local copy is retained */ }
      throw error;
    }
    const after = await readRemote(handle);
    return after.hash === await fingerprint(data) ? { hash: after.hash } : { changed: after };
  }
  async function reconcile(record, handle, writePending = true) {
    if (!handle) { conflict = null; return result(record.data, 'local', '이 브라우저에 저장됩니다.'); }
    if (!await permission(handle)) return result(record.data, 'permission', '동기화 폴더 권한이 필요합니다. 연결 버튼을 눌러 주세요.');
    const remote = await readRemote(handle);
    const localHash = record.data === null ? null : await fingerprint(record.data);
    if (remote.hash === MISSING) {
      if (record.base && record.base !== MISSING) return conflicting(record, remote, '동기화 파일이 삭제되어 로컬 데이터를 보존했습니다.');
      if (record.base === null) {
        if (record.data !== null) return conflicting(record, remote, '동기화 파일이 없어 로컬 데이터의 처리 방법을 선택해 주세요.');
        record.base = MISSING;
        await persist(record);
      }
      if (record.data === null || !record.pending || !writePending) return result(record.data, 'synced', '동기화 폴더가 연결되었습니다. 파일은 첫 저장 때 생성됩니다.');
    } else if (record.data === null || (record.base === localHash && localHash !== remote.hash)) {
      record.data = remote.data;
      record.base = remote.hash;
      record.pending = false;
      await persist(record);
      conflict = null;
      return result(record.data, 'synced', '동기화 파일을 불러왔습니다.');
    } else if (localHash === remote.hash) {
      if (record.base !== remote.hash || record.pending) {
        record.base = remote.hash;
        record.pending = false;
        await persist(record);
      }
      conflict = null;
      return result(record.data, 'synced', '동기화 파일과 일치합니다.');
    } else if (record.base !== remote.hash) {
      return conflicting(record, remote);
    } else if (!record.pending || !writePending) {
      return conflicting(record, remote, '로컬 데이터와 동기화 기록이 달라 확인이 필요합니다.');
    }
    const written = await writeRemote(handle, record.data, remote.hash);
    if (written.changed) return conflicting(record, written.changed, '동기화 파일이 다시 변경되어 덮어쓰지 않았습니다.');
    record.base = written.hash;
    record.pending = false;
    await persist(record);
    conflict = null;
    return result(record.data, 'synced', '동기화 파일에 저장했습니다.');
  }

  async function refreshNow() {
    let record = emptyRecord();
    try {
      record = await readRecord();
      try { folder = await readHandle() || null; } catch { folder = null; }
      return await reconcile(record, folder);
    } catch (error) { return fail(record.data, error); }
  }
  function load() { return run(refreshNow); }
  function refresh() { return run(refreshNow); }
  function save(value) {
    return run(async () => {
      const data = dataValue(value);
      if (!data) {
        let current = null;
        try { current = (await readRecord()).data; } catch { /* invalid data stays untouched */ }
        return result(current, 'error', '입력 데이터가 올바르지 않아 저장하지 않았습니다.');
      }
      let record = emptyRecord();
      try {
        record = await readRecord();
        if (observedData !== undefined && observedData !== JSON.stringify(record.data)) {
          return { data: clone(data), mode: 'error', message: '다른 창에서 데이터가 변경되어 저장하지 않았습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.', latestData: clone(record.data) };
        }
        record.data = data;
        record.pending = true;
        await persist(record);
        try { folder = await readHandle() || null; } catch { folder = null; }
        if (!folder) {
          record.base = null; record.pending = false;
          await persist(record);
          return result(data, 'local', '이 브라우저에 저장했습니다.');
        }
        return await reconcile(record, folder);
      } catch (error) { return fail(data, error); }
    });
  }
  function connect() {
    if (typeof globalThis.showDirectoryPicker !== 'function') return run(async () => {
      let data = null;
      try { data = (await readRecord()).data; } catch { /* report browser support failure */ }
      return result(data, 'error', '이 브라우저는 폴더 연결을 지원하지 않습니다.');
    });
    // Start the picker before awaiting anything, while the button gesture is active.
    let selection;
    try {
      selection = Promise.resolve(globalThis.showDirectoryPicker({ mode: 'readwrite' }))
        .then(value => ({ value }), error => ({ error }));
    } catch (error) {
      return run(async () => {
        let data = null;
        try { data = (await readRecord()).data; } catch { /* keep original error */ }
        return fail(data, error);
      });
    }
    return run(async () => {
      let record = emptyRecord();
      try {
        const picked = await selection;
        if (picked.error) throw picked.error;
        const selected = picked.value;
        record = await readRecord();
        // Reset the old baseline before replacing the folder handle.
        record.base = null;
        record.pending = record.data !== null;
        await persist(record);
        await writeHandle(selected);
        folder = selected;
        if (!await permission(folder)) return result(record.data, 'permission', '동기화 폴더 권한이 필요합니다. 연결 버튼을 눌러 주세요.');
        const remote = await readRemote(folder);
        if (remote.hash === MISSING) {
          record.base = MISSING;
          await persist(record);
        }
        return await reconcile(record, folder);
      } catch (error) {
        if (error?.name === 'AbortError') {
          const current = await refreshNow();
          return { ...current, message: '폴더 선택을 취소했습니다. 기존 설정을 유지합니다.' };
        }
        return fail(record.data, error);
      }
    });
  }
  function reconnect() {
    if (!folder || typeof folder.requestPermission !== 'function') return run(async () => {
      let data = null;
      try { data = (await readRecord()).data; } catch { /* report missing handle */ }
      return result(data, 'local', '동기화 폴더를 다시 선택해 주세요.');
    });
    let requested;
    try {
      requested = Promise.resolve(folder.requestPermission({ mode: 'readwrite' }))
        .then(value => ({ value }), error => ({ error }));
    } catch (error) {
      return run(async () => {
        let data = null;
        try { data = (await readRecord()).data; } catch { /* keep original error */ }
        return fail(data, error);
      });
    }
    return run(async () => {
      let data = null;
      try {
        const permissionResult = await requested;
        if (permissionResult.error) throw permissionResult.error;
        data = (await readRecord()).data;
        if (permissionResult.value !== 'granted') return result(data, 'permission', '동기화 폴더 권한이 허용되지 않았습니다.');
        return await refreshNow();
      } catch (error) { return fail(data, error); }
    });
  }
  function disconnect() {
    return run(async () => {
      let record = emptyRecord();
      try {
        record = await readRecord();
        await deleteHandle();
        folder = null; conflict = null;
        record.base = null; record.pending = false;
        await persist(record);
        return result(record.data, 'local', '동기화 연결을 해제했습니다. 폴더의 파일은 유지됩니다.');
      } catch (error) { return fail(record.data, error); }
    });
  }
  function resolveConflict(useRemote) {
    return run(async () => {
      let record = emptyRecord();
      try {
        record = await readRecord();
        if (!folder || !conflict || !await permission(folder)) return result(record.data, 'permission', '동기화 폴더와 충돌 상태를 다시 확인해 주세요.');
        const remote = await readRemote(folder);
        if (observedData !== undefined && observedData !== JSON.stringify(record.data)) {
          return conflicting(record, remote, '다른 창에서 로컬 데이터가 변경되어 선택을 다시 확인해 주세요.');
        }
        if (remote.hash !== conflict.hash) return conflicting(record, remote, '동기화 파일이 다시 변경되어 선택을 다시 확인해 주세요.');
        if (useRemote) {
          if (remote.hash === MISSING) return conflicting(record, remote, '동기화 파일이 없어 가져올 수 없습니다.');
          record.data = remote.data; record.base = remote.hash; record.pending = false;
        } else {
          if (record.data === null) return result(null, 'error', '덮어쓸 로컬 데이터가 없습니다.');
          const written = await writeRemote(folder, record.data, remote.hash);
          if (written.changed) return conflicting(record, written.changed, '동기화 파일이 다시 변경되어 덮어쓰지 않았습니다.');
          record.base = written.hash; record.pending = false;
        }
        await persist(record);
        conflict = null;
        return result(record.data, 'synced', useRemote ? '동기화 파일을 가져왔습니다.' : '로컬 데이터로 동기화 파일을 갱신했습니다.');
      } catch (error) { return fail(record.data, error); }
    });
  }
  function useRemote() { return resolveConflict(true); }
  function useLocal() { return resolveConflict(false); }

  function updateFromOther(serialized) {
    if (!listening || serialized === lastWritten) return;
    void refresh().then(value => { if (listening) onChange(value); });
  }
  const storageListener = event => { if (event.key === KEY) updateFromOther(event.newValue); };
  const chromeListener = (changes, area) => { if (area === 'local' && changes[KEY]) updateFromOther(JSON.stringify(changes[KEY].newValue)); };
  globalThis.addEventListener?.('storage', storageListener);
  globalThis.chrome?.storage?.onChanged?.addListener(chromeListener);
  async function destroy() {
    listening = false;
    globalThis.removeEventListener?.('storage', storageListener);
    globalThis.chrome?.storage?.onChanged?.removeListener(chromeListener);
    if (database) { try { (await database).close(); } catch { /* no open database */ } }
  }
  return { load, save, connect, reconnect, disconnect, refresh, useRemote, useLocal, destroy };
}
