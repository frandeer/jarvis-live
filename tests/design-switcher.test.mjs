import test from 'node:test';
import assert from 'node:assert/strict';
import { setupDesignSwitcher } from '../design-switcher.js';

class Button extends EventTarget {
  constructor(design) {
    super();
    this.dataset = { view: design };
    this.attributes = new Map();
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  click() { this.dispatchEvent(new Event('click')); }
}

function fixture({ url = 'http://localhost:3000/', saved, denyStorage = false, denyHistory = false } = {}) {
  const buttons = Object.fromEntries(['orbit', 'glass', 'dawn', 'pearl', 'invalid'].map(design => [design, new Button(design)]));
  const storage = new Map(saved === undefined ? [] : [['jarvis-design', saved]]);
  const writes = [], replacements = [], events = [];
  const view = new EventTarget();
  view.location = { href: url };
  view.CustomEvent = CustomEvent;
  view.localStorage = {
    getItem(key) { if (denyStorage) throw new Error('storage denied'); return storage.get(key) ?? null; },
    setItem(key, value) { if (denyStorage) throw new Error('storage denied'); writes.push([key, value]); storage.set(key, value); },
  };
  view.history = {
    state: { previous: true },
    replaceState(state, title, next) {
      if (denyHistory) throw new Error('history denied');
      replacements.push({ state, title, url: String(next) });
      view.location.href = String(next);
    },
  };
  const root = new EventTarget();
  root.dataset = { design: 'orbit' };
  root.ownerDocument = { defaultView: view };
  root.querySelector = selector => selector === '#design-switcher' ? {
    querySelectorAll: query => query === 'button[data-view]' ? Object.values(buttons) : [],
  } : null;
  root.addEventListener('designchange', event => events.push({ detail: event.detail, bubbles: event.bubbles }));
  const pressed = () => Object.fromEntries(Object.entries(buttons).map(([name, button]) => [name, button.getAttribute('aria-pressed')]));
  return { view, root, buttons, storage, writes, replacements, events, pressed };
}

const pressed = selected => Object.fromEntries(['orbit', 'glass', 'dawn', 'pearl', 'invalid'].map(design => [design, String(design === selected)]));

test('valid URL design takes precedence and initial state is announced if changed', () => {
  const f = fixture({ url: 'http://localhost:3000/?design=glass#section', saved: 'pearl' });
  const cleanup = setupDesignSwitcher(f.root);
  assert.equal(f.root.dataset.design, 'glass');
  assert.deepEqual(f.pressed(), pressed('glass'));
  assert.deepEqual(f.events, [{ detail: { design: 'glass' }, bubbles: true }]);
  assert.equal(f.storage.get('jarvis-design'), 'pearl');
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.replacements, []);
  cleanup();
});

test('invalid or absent URL values fall back to saved value and then orbit', () => {
  const saved = fixture({ url: 'http://localhost:3000/?design=unknown', saved: 'pearl' });
  const cleanSaved = setupDesignSwitcher(saved.root);
  assert.equal(saved.root.dataset.design, 'pearl');
  assert.deepEqual(saved.pressed(), pressed('pearl'));
  cleanSaved();

  const fallback = fixture({ saved: 'unknown' });
  const cleanFallback = setupDesignSwitcher(fallback.root);
  assert.equal(fallback.root.dataset.design, 'orbit');
  assert.deepEqual(fallback.pressed(), pressed('orbit'));
  assert.deepEqual(fallback.events, []);
  cleanFallback();
});

test('dawn and pearl are each selectable directly from URL and from buttons', () => {
  for (const design of ['dawn', 'pearl']) {
    const f = fixture({ url: `http://localhost:3000/?design=${design}`, saved: 'glass' });
    const cleanup = setupDesignSwitcher(f.root);
    assert.equal(f.root.dataset.design, design);
    assert.deepEqual(f.pressed(), pressed(design));
    f.buttons.orbit.click();
    f.buttons[design].click();
    assert.equal(f.root.dataset.design, design);
    assert.equal(f.storage.get('jarvis-design'), design);
    assert.equal(new URL(f.view.location.href).searchParams.get('design'), design);
    assert.equal(f.events.at(-1).detail.design, design);
    cleanup();
  }
});

test('legacy prism URL maps to dawn and takes precedence over saved design', () => {
  const f = fixture({ url: 'http://localhost:3000/?design=prism&other=kept#section', saved: 'pearl' });
  const cleanup = setupDesignSwitcher(f.root);
  assert.equal(f.root.dataset.design, 'dawn');
  assert.deepEqual(f.pressed(), pressed('dawn'));
  assert.deepEqual(f.events, [{ detail: { design: 'dawn' }, bubbles: true }]);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.replacements, []);
  f.buttons.dawn.click();
  const url = new URL(f.view.location.href);
  assert.equal(url.searchParams.get('design'), 'dawn');
  assert.equal(url.searchParams.get('other'), 'kept');
  assert.equal(url.hash, '#section');
  assert.equal(f.storage.get('jarvis-design'), 'dawn');
  assert.equal(f.events.length, 1);
  cleanup();
});

test('legacy saved prism maps to dawn when no valid URL design is supplied', () => {
  for (const url of ['http://localhost:3000/', 'http://localhost:3000/?design=unknown']) {
    const f = fixture({ url, saved: 'prism' });
    const cleanup = setupDesignSwitcher(f.root);
    assert.equal(f.root.dataset.design, 'dawn');
    assert.deepEqual(f.pressed(), pressed('dawn'));
    assert.equal(f.events[0].detail.design, 'dawn');
    assert.deepEqual(f.writes, []);
    cleanup();
  }
});

test('activation saves the design and preserves query, hash, and history state', () => {
  const f = fixture({ url: 'http://localhost:3000/dashboard?mode=work&tag=a&tag=b#scene' });
  const cleanup = setupDesignSwitcher(f.root);
  f.buttons.dawn.click();
  assert.equal(f.root.dataset.design, 'dawn');
  assert.deepEqual(f.pressed(), pressed('dawn'));
  assert.deepEqual(f.writes, [['jarvis-design', 'dawn']]);
  const next = new URL(f.view.location.href);
  assert.equal(next.pathname, '/dashboard');
  assert.equal(next.searchParams.get('design'), 'dawn');
  assert.equal(next.searchParams.get('mode'), 'work');
  assert.deepEqual(next.searchParams.getAll('tag'), ['a', 'b']);
  assert.equal(next.hash, '#scene');
  assert.equal(f.replacements[0].state, f.view.history.state);
  assert.deepEqual(f.events, [{ detail: { design: 'dawn' }, bubbles: true }]);
  f.buttons.dawn.click();
  assert.equal(f.events.length, 1);
  f.buttons.invalid.click();
  assert.equal(f.root.dataset.design, 'dawn');
  assert.equal(f.events.length, 1);
  cleanup();
});

test('storage and history failures do not block selecting a design', () => {
  const storageDenied = fixture({ denyStorage: true });
  const cleanStorage = setupDesignSwitcher(storageDenied.root);
  storageDenied.buttons.glass.click();
  assert.equal(storageDenied.root.dataset.design, 'glass');
  assert.equal(new URL(storageDenied.view.location.href).searchParams.get('design'), 'glass');
  assert.equal(storageDenied.events.at(-1).detail.design, 'glass');
  cleanStorage();

  const historyDenied = fixture({ denyHistory: true });
  const cleanHistory = setupDesignSwitcher(historyDenied.root);
  historyDenied.buttons.pearl.click();
  assert.equal(historyDenied.root.dataset.design, 'pearl');
  assert.equal(historyDenied.storage.get('jarvis-design'), 'pearl');
  assert.equal(historyDenied.events.at(-1).detail.design, 'pearl');
  cleanHistory();
});

test('history navigation updates selection; cleanup removes all listeners', () => {
  const f = fixture({ saved: 'glass' });
  const cleanup = setupDesignSwitcher(f.root);
  f.view.location.href = 'http://localhost:3000/?design=pearl#history';
  f.view.dispatchEvent(new Event('popstate'));
  assert.equal(f.root.dataset.design, 'pearl');
  assert.deepEqual(f.pressed(), pressed('pearl'));
  assert.equal(f.events.at(-1).detail.design, 'pearl');
  assert.deepEqual(f.writes, []);
  cleanup();
  f.buttons.orbit.click();
  f.view.location.href = 'http://localhost:3000/?design=orbit';
  f.view.dispatchEvent(new Event('popstate'));
  assert.equal(f.root.dataset.design, 'pearl');
  assert.equal(f.events.length, 2);
});

test('missing root is harmless', () => {
  assert.doesNotThrow(() => setupDesignSwitcher(null)());
});
