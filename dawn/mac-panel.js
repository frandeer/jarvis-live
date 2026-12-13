import { createMacClient } from './mac-client.js';
import { mountMacWidget } from './mac-widget.js';

// The two Dawn distributions share this panel. Keep its display setting out of sync.
export function setupMacPanel() {
  const panel = document.getElementById('mac-panel');
  const toggle = document.getElementById('mac-link');
  const brand = document.querySelector('.brand');
  const compact = matchMedia('(max-width: 900px), (max-height: 510px)');
  const modal = document.getElementById('mac-dialog');
  const dock = document.querySelector('.sky');
  const client = createMacClient();
  brand.href = client.home;
  const key = 'dawn-mac-visible';
  const mac = /^mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  let visible = mac, unmount;
  try { visible = (localStorage.getItem(key) ?? (mac ? 'on':'off')) === 'on'; } catch {}
  function render() {
    const mini = compact.matches;
    const expanded = mini ? modal.open : visible;
    toggle.setAttribute('aria-pressed',String(expanded));
    toggle.title = expanded ? 'Mac 위젯 숨기기' : 'Mac 위젯 열기';
    toggle.setAttribute('aria-label',toggle.title);
    panel.hidden = !expanded;
    if (!expanded) {
      unmount?.();
      unmount = null;
    } else {
      const target = mini ? modal : dock;
      if (panel.parentElement !== target) target.append(panel);
      unmount ??= mountMacWidget(panel,client);
    }
  }
  toggle.onclick = () => {
    if (compact.matches) modal.showModal();
    else {
      visible = !visible;
      try { localStorage.setItem(key, visible ? 'on' : 'off'); } catch {}
    }
    render();
  };
  modal.addEventListener('close',render);
  compact.addEventListener('change',() => {
    if (modal.open) modal.close();
    render();
  });
  window.addEventListener('storage',event => {
    if (event.key === key) { visible = event.newValue === 'on'; render(); }
  });
  render();
}
