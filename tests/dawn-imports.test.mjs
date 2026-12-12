import test from 'node:test';
import assert from 'node:assert/strict';
import { readFavorites } from '../dawn/imports.js';

function backup() {
  return {
    version: 2,
    settings: { apiKey: 'DO-NOT-IMPORT', userName: 'PRIVATE-NAME' },
    layout: [{ id: 'w_links', type: 'links' }, { id: 'w_notes', type: 'memo' }],
    data: {
      w_links: {
        cats: ['업무', '개인', '빈 그룹'], defaultCat: '업무',
        folders: [{ id: 'folder-1', name: '자료', cat: '업무' }, { id: 'folder-2', name: '여행', cat: '개인' }],
        items: [
          { name: '검색', url: 'https://example.com/search', cat: '업무' },
          { name: '자료실', url: 'https://example.com/docs', cat: '업무', folderId: 'folder-1' },
          { name: '여행', url: 'https://example.net/', cat: '개인', folderId: 'folder-2' },
          { name: '차단', url: 'javascript:alert(1)', cat: '개인' },
          { name: '계정', url: 'https://user:secret@example.com/', cat: '개인' },
        ],
      },
      w_notes: { text: 'PRIVATE-NOTES', items: [{ name: 'not a bookmark', url: 'https://private.example/' }] },
    },
  };
}

async function encrypted(payload, password) {
  const encoder = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('my-dashboard-encrypted:1') }, key, encoder.encode(JSON.stringify(payload)));
  const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return { format: 'my-dashboard-encrypted', version: 1, kdf: 'PBKDF2-SHA256', iterations: 600000, cipher: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext) };
}

test('My Dashboard backup imports only bookmarks in group and folder order', async () => {
  const result = await readFavorites(JSON.stringify(backup()));
  assert.deepEqual(result.groups, ['업무', '업무 / 자료', '개인', '개인 / 여행', '빈 그룹']);
  assert.deepEqual(result.links, [
    { title: '검색', url: 'https://example.com/search', group: '업무' },
    { title: '자료실', url: 'https://example.com/docs', group: '업무 / 자료' },
    { title: '여행', url: 'https://example.net/', group: '개인 / 여행' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /DO-NOT-IMPORT|PRIVATE|secret/);
});

test('Dawn JSON preserves group order and excludes unsafe URLs and credentials', async () => {
  const input = {
    groups: ['기본', '작업', '빈 그룹'], otherPrivateField: 'DO-NOT-IMPORT',
    links: [
      { title: '문서', url: 'https://example.com/docs?a=1&b=2', group: '작업', secret: 'PRIVATE' },
      { title: '', url: 'http://example.net', group: '새 그룹' },
      { title: 'XSS', url: 'javascript:alert(1)', group: '작업' },
      { title: '계정', url: 'https://u:p@example.com', group: '작업' },
      { title: '빈 계정', url: 'https://@example.com', group: '작업' },
      { title: '파일', url: 'file:///etc/passwd', group: '작업' },
      { title: '개행', url: 'https://example.com/\nfoo', group: '작업' },
    ],
  };
  const result = await readFavorites(JSON.stringify(input));
  assert.deepEqual(result.groups, ['기본', '작업', '빈 그룹', '새 그룹']);
  assert.deepEqual(result.links, [
    { title: '문서', url: 'https://example.com/docs?a=1&b=2', group: '작업' },
    { title: 'example.net', url: 'http://example.net/', group: '새 그룹' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|DO-NOT-IMPORT/);
});

test('version 1 encrypted backup unlocks locally and reports wrong passwords', async () => {
  const password = 'correct-password-123';
  const envelope = await encrypted(backup(), password);
  assert.deepEqual(await readFavorites(JSON.stringify(envelope)), { locked: true });
  assert.deepEqual(await readFavorites(JSON.stringify(envelope), password), await readFavorites(JSON.stringify(backup())));
  await assert.rejects(readFavorites(JSON.stringify(envelope), 'wrong-password'), /비밀번호/);
  await assert.rejects(readFavorites(JSON.stringify({ ...envelope, version: 2 })), /지원하지 않는/);
  const tampered = { ...envelope, salt: 'invalid' };
  await assert.rejects(readFavorites(JSON.stringify(tampered), password), /손상/);
  await assert.rejects(readFavorites(JSON.stringify(tampered)), /손상/);
});

test('encrypted sync snapshots unwrap the state before extracting links', async () => {
  const password = 'correct-password-123';
  const envelope = await encrypted({ format: 'dashboard-sync-version', state: backup(), secret: 'PRIVATE-SYNC' }, password);
  const result = await readFavorites(JSON.stringify(envelope), password);
  assert.equal(result.links.length, 3);
  assert.equal(result.links[1].group, '업무 / 자료');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test('HTML bookmarks parse folder hierarchy without parsing HTML or requesting resources', async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('network forbidden'); });
  const oldDOMParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');
  Object.defineProperty(globalThis, 'DOMParser', { configurable: true, get() { throw new Error('DOM parsing forbidden'); } });
  t.after(() => { if (oldDOMParser) Object.defineProperty(globalThis, 'DOMParser', oldDOMParser); else delete globalThis.DOMParser; });
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
  <META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
  <H1>Bookmarks</H1><DL><p>
  <DT><A HREF="https://example.com/?x=1&amp;y=2" ICON="https://tracking.invalid/icon.png">검색 &amp; 뉴스</A>
  <DT><H3>업무</H3><DL><p>
    <DT><A HREF='https://example.com/work'>일</A>
    <DT><H3>자료 &amp; 문서</H3><DL><p>
      <DT><A HREF="https://example.net/docs">참고 &lt;자료&gt;</A>
      <DT><A HREF="https://user@example.net/">차단</A>
      <DT><A HREF="javascript&#58;alert(1)">실행</A>
    </DL><p>
    <img src="https://tracking.invalid/image"><iframe src="https://tracking.invalid/frame"></iframe>
    <script><a href="https://tracking.invalid/secret">hidden</a></script>
  </DL><p></DL><p>`;
  const result = await readFavorites(html);
  assert.deepEqual(result.groups, ['기본', '업무', '업무 / 자료 & 문서']);
  assert.deepEqual(result.links, [
    { title: '검색 & 뉴스', url: 'https://example.com/?x=1&y=2', group: '기본' },
    { title: '일', url: 'https://example.com/work', group: '업무' },
    { title: '참고 <자료>', url: 'https://example.net/docs', group: '업무 / 자료 & 문서' },
  ]);
});

test('link and group limits are enforced, and individual text and URL sizes stay bounded', async () => {
  const title = 't'.repeat(300), group = 'g'.repeat(140);
  const result = await readFavorites(JSON.stringify({ groups: [group], links: [
    { title, url: 'https://example.com/', group },
    { title: 'long', url: 'https://example.com/' + 'x'.repeat(4100), group },
  ] }));
  assert.equal(result.links.length, 1);
  assert.equal(result.links[0].title.length, 256);
  assert.equal(result.links[0].group.length, 120);
  await assert.rejects(readFavorites(JSON.stringify({ groups: [], links: Array(1001).fill({ title: 'x', url: 'https://example.com/' }) })), /많/);
  await assert.rejects(readFavorites(JSON.stringify({ groups: Array.from({ length: 501 }, (_, i) => `그룹${i}`), links: [] })), /많/);
});

test('invalid formats and malformed data report Korean errors', async () => {
  for (const input of ['', 'not a bookmark', '{broken', '[]', '{}', JSON.stringify({ data: { w_notes: { text: 'private' } }, layout: [] })]) {
    await assert.rejects(readFavorites(input), error => /[가-힣]/u.test(error.message));
  }
});
