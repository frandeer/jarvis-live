import assert from 'node:assert/strict';
import test from 'node:test';
import {createMacClient} from '../dawn/mac-client.js';

const extension = new URL('chrome-extension://abcdefghijklmnop/index.html');
const permission = {origins:['http://127.0.0.1/*']};
const local = new URL('http://localhost:4321/dawn/');
const json = data => Response.json(data);
test('connection is requested on demand and revoked access immediately blocks new requests', async () => {
  let requests = 0, allowed = false, opened = 0;
  const permissions = {
    request: scope => { assert.deepEqual(scope,permission); requests++; return (allowed = true); },
    contains: scope => { assert.deepEqual(scope,permission); return allowed; },
  };
  const client = createMacClient({page:extension,permissions,send:async (url,init) => {
    assert.equal(url,'http://127.0.0.1:4317/api/dawn/open/finder');
    assert.equal(init.method,'POST');
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.deepEqual(init.headers,{'X-Aion-Control':'1'});
    assert.equal(init.body,undefined);
    opened++;
    return json({ok:true});
  }});
  assert.equal(await client.hasAccess(),false);
  await assert.rejects(client.apps(),/권한/);
  assert.equal(requests,0);
  assert.equal(opened,0);
  const pending = client.requestAccess();
  assert.equal(requests,1);
  assert.equal(await pending,true);
  assert.equal((await client.open('finder')).ok,true);
  allowed = false;
  await assert.rejects(client.open('finder'), /권한/);
  assert.equal(opened,1);
});

test('Dawn uses the serving loopback port and accepts local-only app IDs and PNG icons', async () => {
  const routes = [];
  const client = createMacClient({page:local,send:async url => {
    const target = new URL(url);
    assert.equal(target.origin,local.origin);
    routes.push(target.pathname);
    return url.includes('/icon/') ? new Response('test',{headers:{'Content-Type':'image/png'}}) : json({ok:true});
  }});
  assert.equal(client.home,'http://localhost:4321/?design=dawn');
  assert.ok(await client.hasAccess());
  await client.status(); await client.apps();
  const blob = await client.icon('app-0123456789abcdefabcd');
  assert.match(blob,/^blob:/);
  URL.revokeObjectURL(blob);
  for (const name of [undefined, 'Chrome', '../other','app-', 'finder/sh', 'file:///Applications/Finder.app']) {
    await assert.rejects(client.open(name),/목록/);
    await assert.rejects(client.icon(name),/목록/);
  }
  assert.deepEqual(routes,['/api/dawn/status','/api/dawn/apps','/api/dawn/icon/app-0123456789abcdefabcd']);
});

test('web pages and unavailable extension permission APIs cannot use this client', async () => {
  for (const page of [new URL('https://example.org'),new URL('http://192.168.1.2'),new URL('file:///dawn/index.html'),extension]) {
    const client = createMacClient({page,permissions:{},send: () => assert.fail('no outbound request expected')});
    assert.equal(await client.requestAccess(),false);
    assert.equal(await client.hasAccess(),false);
    await assert.rejects(client.status(),/권한/);
  }
});

test('offline and denied calls provide useful messages and invalid launches never report success', async () => {
  const call = send => createMacClient({page:local,send}).open('notes');
  await assert.rejects(call(async () => {throw new Error('network');}),/Start AION/);
  await assert.rejects(call(async () => new Response('',{status:403})),/허용/);
  await assert.rejects(call(async () => json({ok:false})),/열지/);
  await assert.rejects(call(async () => new Response('OK')),/응답/);
});
