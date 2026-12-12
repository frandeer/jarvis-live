const DESIGNS = new Set(['orbit', 'glass', 'prism']);
const STORAGE_KEY = 'jarvis-design';

export function setupDesignSwitcher(root) {
  if (!root) return () => {};
  const view = root.ownerDocument.defaultView;
  const group = root.querySelector('#design-switcher');
  const buttons = group ? [...group.querySelectorAll('button[data-view]')] : [];

  function selectedDesign() {
    try {
      const fromUrl = new URL(view.location.href).searchParams.get('design');
      if (DESIGNS.has(fromUrl)) return fromUrl;
    } catch {}
    try {
      const saved = view.localStorage.getItem(STORAGE_KEY);
      if (DESIGNS.has(saved)) return saved;
    } catch {}
    return 'orbit';
  }

  function apply(design, save = false) {
    if (!DESIGNS.has(design)) return;
    const changed = root.dataset.design !== design;
    if (changed) root.dataset.design = design;
    for (const button of buttons) {
      const pressed = String(button.dataset.view === design);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }
    if (save) {
      try { view.localStorage.setItem(STORAGE_KEY, design); } catch {}
      try {
        const url = new URL(view.location.href);
        url.searchParams.set('design', design);
        view.history.replaceState(view.history.state, '', url);
      } catch {}
    }
    if (changed) root.dispatchEvent(new view.CustomEvent('designchange', { detail: { design }, bubbles: true }));
  }

  const handlers = buttons.map(button => {
    const handler = () => apply(button.dataset.view, true);
    button.addEventListener('click', handler);
    return handler;
  });
  const onPopState = () => apply(selectedDesign());
  view.addEventListener('popstate', onPopState);
  apply(selectedDesign());

  return () => {
    buttons.forEach((button, index) => button.removeEventListener('click', handlers[index]));
    view.removeEventListener('popstate', onPopState);
  };
}
