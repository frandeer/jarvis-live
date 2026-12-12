const ENCRYPTED_FORMAT = 'my-dashboard-encrypted';
const MAX_TEXT = 20 * 1024 * 1024;
const MAX_LINKS = 1000;
const MAX_GROUPS = 500;

function groupName(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : '기본';
}

function collector() {
  const groups = [], links = [], seen = new Set();
  function addGroup(raw) {
    const group = groupName(raw);
    if (!seen.has(group)) {
      if (groups.length >= MAX_GROUPS) throw new Error('그룹은 최대 500개까지 가져올 수 있습니다.');
      seen.add(group); groups.push(group);
    }
    return group;
  }
  function addLink(item, rawGroup) {
    if (!item || typeof item.url !== 'string' || item.url.length > 4096 || /[\u0000-\u001f\u007f]/u.test(item.url)) return;
    const input = item.url.trim();
    const authority = input.match(/^https?:\/\/([^/?#]*)/i)?.[1];
    if (!authority || authority.includes('@')) return;
    let url;
    try { url = new URL(input); } catch { return; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 4096) return;
    if (links.length >= MAX_LINKS) throw new Error('즐겨찾기는 최대 1000개까지 가져올 수 있습니다.');
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 256) : '';
    links.push({ title: title || url.hostname.slice(0, 256), url: url.href, group: addGroup(rawGroup) });
  }
  return { addGroup, addLink, result() { if (!groups.length) addGroup('기본'); return { links, groups }; } };
}

function base64(value, expectedLength) {
  if (typeof value !== 'string' || value.length > MAX_TEXT || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new Error('잘못된 암호화 파일입니다.');
  }
  let decoded;
  try {
    const binary = atob(value);
    decoded = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) decoded[index] = binary.charCodeAt(index);
  }
  catch { throw new Error('잘못된 암호화 파일입니다.'); }
  if (expectedLength && decoded.length !== expectedLength) throw new Error('잘못된 암호화 파일입니다.');
  return decoded;
}

async function decrypt(envelope, password) {
  if (envelope.version !== 1 || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== 600000 || envelope.cipher !== 'AES-256-GCM') {
    throw new Error('지원하지 않는 암호화 파일 형식입니다.');
  }
  let salt, iv, ciphertext;
  try {
    salt = base64(envelope.salt, 16); iv = base64(envelope.iv, 12); ciphertext = base64(envelope.ciphertext);
    if (ciphertext.length < 16) throw new Error();
  } catch { throw new Error('잘못되었거나 손상된 암호화 파일입니다.'); }
  if (!password) return null;
  if (!globalThis.crypto?.subtle) throw new Error('이 브라우저에서는 암호화 파일을 열 수 없습니다.');
  try {
    const encoder = new TextEncoder();
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(`${ENCRYPTED_FORMAT}:1`) }, key, ciphertext);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch { throw new Error('비밀번호가 다르거나 암호화 파일이 손상되었습니다.'); }
}

function readJson(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('지원하지 않는 즐겨찾기 파일입니다.');
  if (value.format === 'dashboard-sync-version') value = value.state;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('지원하지 않는 즐겨찾기 파일입니다.');
  const out = collector();
  if (Array.isArray(value.links) && Array.isArray(value.groups)) {
    if (value.links.length > MAX_LINKS || value.groups.length > MAX_GROUPS) throw new Error('즐겨찾기 또는 그룹의 개수가 너무 많습니다.');
    value.groups.forEach(group => out.addGroup(group));
    value.links.forEach(item => out.addLink(item, item?.group));
    return out.result();
  }
  if (!value.data || typeof value.data !== 'object' || Array.isArray(value.data)) throw new Error('즐겨찾기 데이터가 없습니다.');
  const widgets = Array.isArray(value.layout)
    ? value.layout.filter(widget => widget && widget.type === 'links' && typeof widget.id === 'string')
    : Object.hasOwn(value.data, 'w_links') ? [{ id: 'w_links' }] : [];
  if (!widgets.length) throw new Error('즐겨찾기 데이터가 없습니다.');
  let inputItems = 0;
  for (const widget of widgets) {
    const data = Object.hasOwn(value.data, widget.id) ? value.data[widget.id] : null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const items = Array.isArray(data.items) ? data.items : [];
    const cats = Array.isArray(data.cats) ? data.cats : ['기본'];
    const folders = Array.isArray(data.folders) ? data.folders : [];
    inputItems += items.length;
    if (inputItems > MAX_LINKS || cats.length > MAX_GROUPS || folders.length > MAX_GROUPS) throw new Error('즐겨찾기 또는 그룹의 개수가 너무 많습니다.');
    const fallback = groupName(data.defaultCat || (cats.includes('기본') ? '기본' : cats[0]));
    for (const rawCat of cats) {
      const cat = groupName(rawCat);
      out.addGroup(cat);
      for (const folder of folders) {
        if (folder && groupName(folder.cat || fallback) === cat && typeof folder.name === 'string' && folder.name.trim()) out.addGroup(`${cat} / ${folder.name.trim()}`);
      }
    }
    const byId = new Map(folders.filter(folder => folder && typeof folder.id === 'string').map(folder => [folder.id, folder]));
    for (const item of items) {
      const cat = groupName(item?.cat || fallback);
      const folder = byId.get(item?.folderId);
      const path = folder && typeof folder.name === 'string' && folder.name.trim() ? `${cat} / ${folder.name.trim()}` : cat;
      out.addLink({ title: item?.name, url: item?.url }, path);
    }
  }
  return out.result();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' };
function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? whole;
    const hex = entity[1]?.toLowerCase() === 'x';
    const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return Number.isInteger(point) && point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\ufffd';
  });
}

function hrefFrom(tag) {
  const attributes = tag.replace(/^<\s*a\b/i, '').replace(/>$/, '');
  const pattern = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
  for (const match of attributes.matchAll(pattern)) {
    if (match[1].toLowerCase() === 'href') return decode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return '';
}

// Tokenize only bookmark tags as text. Do not create an HTML document that can load resources.
function readHtml(html) {
  if (!/<!doctype\s+netscape-bookmark-file-1\b/i.test(html) && !/<dl\b/i.test(html)) throw new Error('지원하지 않는 북마크 HTML 파일입니다.');
  const out = collector(), path = [], nesting = [];
  let cursor = 0, capture = null, pendingFolder = '', skip = '';
  while (cursor < html.length) {
    const start = html.indexOf('<', cursor);
    const endOfText = start < 0 ? html.length : start;
    if (capture && !skip) capture.text += html.slice(cursor, endOfText);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      cursor = end < 0 ? html.length : end + 3;
      continue;
    }
    let end = start + 1, quote = '';
    for (; end < html.length; end++) {
      const char = html[end];
      if (quote) { if (char === quote) quote = ''; }
      else if (char === '"' || char === "'") quote = char;
      else if (char === '>') break;
    }
    if (end >= html.length) throw new Error('북마크 HTML 형식이 올바르지 않습니다.');
    const tag = html.slice(start, end + 1), parsed = tag.match(/^<\s*(\/?)\s*([a-z][\w:-]*)/i);
    cursor = end + 1;
    if (!parsed) continue;
    const closing = !!parsed[1], name = parsed[2].toLowerCase();
    if (skip) { if (closing && name === skip) skip = ''; continue; }
    if (!closing && ['script', 'style', 'iframe', 'object', 'svg', 'math', 'template', 'noscript'].includes(name)) { skip = name; continue; }
    if (!closing && name === 'h3') capture = { type: 'folder', text: '' };
    else if (!closing && name === 'a') capture = { type: 'link', text: '', href: hrefFrom(tag) };
    else if (closing && name === 'h3' && capture?.type === 'folder') { pendingFolder = decode(capture.text).trim(); capture = null; }
    else if (closing && name === 'a' && capture?.type === 'link') {
      out.addLink({ title: decode(capture.text), url: capture.href }, path.join(' / ') || '기본'); capture = null;
    } else if (!closing && name === 'dl') {
      if (nesting.length >= 64) throw new Error('북마크 폴더가 너무 깊습니다.');
      const enters = !!pendingFolder;
      if (enters) { path.push(groupName(pendingFolder)); out.addGroup(path.join(' / ')); }
      nesting.push(enters); pendingFolder = '';
    } else if (closing && name === 'dl') {
      if (nesting.pop()) path.pop();
    }
  }
  return out.result();
}

export async function readFavorites(text, password = '') {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw new Error('파일이 비어 있거나 너무 큽니다.');
  if (typeof password !== 'string') throw new Error('비밀번호 형식이 올바르지 않습니다.');
  const input = text.replace(/^\ufeff/, '').trim();
  if (!input.startsWith('{') && !input.startsWith('[')) return readHtml(input);
  let value;
  try { value = JSON.parse(input); } catch { throw new Error('JSON 파일 형식이 올바르지 않습니다.'); }
  if (value?.format === ENCRYPTED_FORMAT) {
    value = await decrypt(value, password);
    if (value === null) return { locked: true };
  }
  return readJson(value);
}
