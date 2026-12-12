import test from 'node:test';
import assert from 'node:assert/strict';
import { selectApps } from '../launcher.js';

const apps = Array.from({length: 9}, (_, i) => ({id: 'app-' + i, name: 'App ' + i}));
const catalog = {apps, recommended: ['app-7','app-1','missing','app-7','app-3']};

test('recommended apps appear first and the launcher fills up to six unique installed slots', () => {
  assert.deepEqual(selectApps(catalog, null), [7,1,3,0,2,4].map(i => apps[i]));
  assert.deepEqual(selectApps({...catalog, apps:apps.slice(0,2)}, null), [apps[1],apps[0]]);
  assert.deepEqual(selectApps({apps:[], recommended:[]}, null), []);
});

test('saved order and shorter lists survive recommendation changes and missing apps', () => {
  const saved = ['app-5', 'app-0', 'app-0', 'removed', 'app-2'];
  assert.deepEqual(selectApps(catalog, saved), [apps[5],apps[0],apps[2]]);
  assert.deepEqual(selectApps(catalog, apps.map(x => x.id)), apps.slice(0,6));
  assert.deepEqual(selectApps(catalog, ['app-2']), [apps[2]]);
});

test('invalid or wholly stale saved preferences fall back to recommendations', () => {
  for (const invalid of ['bad', {id:'app-1'}, [null, 'removed'], []]) {
    assert.deepEqual(selectApps(catalog, invalid), selectApps(catalog, null));
  }
});
