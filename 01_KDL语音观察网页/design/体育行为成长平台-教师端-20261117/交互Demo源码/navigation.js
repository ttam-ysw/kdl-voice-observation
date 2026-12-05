function createTeacherNavigation({ readRoute, isRoute, fallback, capture, display, key="kdl-teacher-demo-navigation-v2" }) {
  const snapshotKey = key + "-screens";
  const snapshots = new Map();
  try {
    for (const [id, value] of JSON.parse(sessionStorage.getItem(snapshotKey) || "[]")) {
      snapshots.set(id, value);
    }
  } catch {}
  let page;
  let backPending = false;
  function newEntry(route, parent = null, kind = null) {
    return {
      id: globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2),
      route, parentRoute: parent?.route || null, depth: parent ? parent.depth + 1 : 0,
      ...(kind === "stagger" ? { tabTransition: true } : {})
    };
  }
  function storeSnapshot() {
    if (!page) return;
    snapshots.delete(page.id);
    snapshots.set(page.id, capture());
    while (snapshots.size > 32) snapshots.delete(snapshots.keys().next().value);
    try { sessionStorage.setItem(snapshotKey, JSON.stringify([...snapshots])); } catch {}
  }
  function stateEntry(route) {
    const saved = history.state?.[key];
    return saved?.id && saved.route === route && Number.isInteger(saved.depth) ? saved : null;
  }
  function transition(next, kind) {
    const from = page?.route;
    page = next;
    display({ from, to: next.route, kind, snapshot: snapshots.get(next.id) });
  }
  function navigate(route, { replace = false, kind = "left" } = {}) {
    if (!isRoute(route) || backPending || route === page?.route) return;
    storeSnapshot();
    const next = replace
      ? { ...newEntry(route), depth: page?.depth || 0, parentRoute: page?.parentRoute || null }
      : newEntry(route, page, kind);
    history[replace ? "replaceState" : "pushState"]({ [key]: next }, "", "#" + route);
    transition(next, kind);
  }
  function parent() {
    return page?.parentRoute || fallback(page?.route || readRoute());
  }
  function back({ clear = false, otherwise = null } = {}) {
    if (backPending) return;
    if (clear && page) snapshots.delete(page.id);
    if (page?.parentRoute) {
      backPending = true;
      if (clear) backWithoutSnapshot = page.id;
      history.back();
    } else {
      const target = otherwise || parent();
      if (target) navigate(target, { replace: true, kind: "right" });
    }
  }
  let backWithoutSnapshot;
  function onHistory() {
    const route = readRoute();
    let next = stateEntry(route);
    backPending = false;
    if (next && next.id === page?.id) return;
    if (backWithoutSnapshot !== page?.id) storeSnapshot();
    backWithoutSnapshot = undefined;
    if (!next) {
      next = newEntry(route, page?.route !== route ? page : null);
      history.replaceState({ [key]: next }, "", "#" + route);
    }
    const goingBack = next.depth < (page?.depth ?? 0);
    const tabTransition = goingBack
      ? page.tabTransition && page.parentRoute === next.route
      : next.tabTransition && next.parentRoute === page?.route;
    transition(next, tabTransition ? "stagger" : goingBack ? "right" : "left");
  }
  function start() {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const route = readRoute();
    const initial = stateEntry(route) || newEntry(route);
    history.replaceState({ [key]: initial }, "", "#" + route);
    transition(initial);
    window.addEventListener("popstate", onHistory);
    window.addEventListener("hashchange", onHistory);
    window.addEventListener("pagehide", storeSnapshot);
  }
  return { start, navigate, back, parent, storeSnapshot };
}
