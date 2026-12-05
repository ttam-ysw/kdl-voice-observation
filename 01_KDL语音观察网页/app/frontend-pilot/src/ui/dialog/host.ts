interface Layer { panel: HTMLElement; overlay: HTMLElement; modal: boolean }
interface HostState { layers: Layer[]; background: Map<HTMLElement, boolean>; observer?: MutationObserver }
const hosts = new WeakMap<HTMLElement, HostState>();

/** All panels live in the current application, including nested card readers. */
export function resolveDialogHost(context?: HTMLElement): HTMLElement {
  const app = context?.closest<HTMLElement>('#app') ?? document.querySelector<HTMLElement>('#app');
  const host = app?.querySelector<HTMLElement>('[data-kdl-dialog-host]');
  if (!host) throw Error('KDL_DIALOG_HOST_REQUIRED');
  return host;
}

export function hostCoordinates(host: HTMLElement) {
  const rect = host.getBoundingClientRect();
  const scaleX = rect.width / (host.offsetWidth || rect.width || 1);
  const scaleY = rect.height / (host.offsetHeight || rect.height || 1);
  return { left: rect.left, top: rect.top, width: host.clientWidth, height: host.clientHeight, scaleX, scaleY,
    point(x: number, y: number) { return { x: (x - rect.left) / scaleX, y: (y - rect.top) / scaleY }; },
    rect(value: DOMRect) { return { x: (value.left - rect.left) / scaleX, y: (value.top - rect.top) / scaleY, width: value.width / scaleX, height: value.height / scaleY }; },
  };
}

export function registerDialogLayer(host: HTMLElement, layer: Layer) {
  let state = hosts.get(host);
  if (!state) { state = { layers: [], background: new Map() }; hosts.set(host, state); }
  const current = state;
  const update = () => {
    const last = current.layers.at(-1);
    current.layers.forEach((item, index) => {
      item.panel.inert = item !== last;
      item.overlay.inert = item !== last;
      item.panel.style.zIndex = String(2 + index * 2);
      item.overlay.style.zIndex = String(1 + index * 2);
      item.panel.dataset.dialogTop = String(item === last);
    });
    if (current.layers.some(item => item.modal)) {
      const root = host.parentElement;
      for (const child of root?.children ?? []) {
        if (!(child instanceof HTMLElement) || child === host || child.contains(host)) continue;
        if (!current.background.has(child)) current.background.set(child, child.inert);
        child.inert = true;
      }
    } else {
      for (const [node, wasInert] of current.background) node.inert = wasInert;
      current.background.clear();
    }
    host.dataset.dialogCount = String(current.layers.length);
  };
  current.layers.push(layer);
  if (!current.observer && host.parentElement) {
    current.observer = new MutationObserver(update);
    current.observer.observe(host.parentElement, { childList: true });
  }
  update();
  let removed = false;
  return {
    isTop: () => current.layers.at(-1) === layer,
    remove() {
      if (removed) return; removed = true;
      current.layers = current.layers.filter(item => item !== layer); layer.panel.inert = false; update();
      if (!current.layers.length) { current.observer?.disconnect(); current.observer = undefined; hosts.delete(host); }
    },
    restoreFocus(trigger?: HTMLElement) {
      const active = current.layers.at(-1)?.panel;
      const target = trigger?.isConnected && !trigger.closest('[inert]') ? trigger
        : active?.querySelector<HTMLElement>('[data-dialog-autofocus],button:not(:disabled),[tabindex="0"]')
          ?? host.parentElement?.querySelector<HTMLElement>('[data-testid="pilot-shell"] button:not(:disabled),[data-testid="pilot-local-workspace"] button:not(:disabled)');
      target?.focus({ preventScroll: true });
    },
  };
}
