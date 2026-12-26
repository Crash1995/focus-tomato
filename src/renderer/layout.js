(function exportLayout(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FocusForgeLayout = api;
})(typeof window !== 'undefined' ? window : globalThis, function createLayout() {
  const defaults = [
    { id: 'timer', w: 4, h: 8 },
    { id: 'tasks', w: 5, h: 8 },
    { id: 'stats', w: 3, h: 4 },
    { id: 'quote', w: 3, h: 4 },
    { id: 'daily', w: 5, h: 2 }
  ];
  const minimums = { timer: [3, 5], tasks: [5, 5], stats: [3, 4], quote: [3, 3], daily: [3, 2] };
  function normalizeLayout(value) {
    const result = [];
    for (const panel of [...(Array.isArray(value) ? value : []), ...defaults]) {
      if (!panel || !Object.hasOwn(minimums, panel.id) || result.some(p => p.id === panel.id)) continue;
      const fallback = defaults.find(p => p.id === panel.id);
      const [minW, minH] = minimums[panel.id];
      const clamp = (n, min, max, defaultValue) => Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : defaultValue;
      result.push({ ...(panel.hidden === true ? { hidden: true } : {}), id: panel.id, w: clamp(panel.w, minW, 12, fallback.w), h: clamp(panel.h, minH, 16, fallback.h) });
    }
    // Older layouts have no quote: split only their stats panel, once.
    if (Array.isArray(value) && value.some(p => p?.id === 'stats') && !value.some(p => p?.id === 'quote')) {
      const stats = result.find(p => p.id === 'stats');
      const oldHeight = stats.h;
      stats.h = Math.max(4, Math.ceil(oldHeight / 2));
      const quote = result.splice(result.findIndex(p => p.id === 'quote'), 1)[0];
      quote.w = stats.w;
      quote.h = Math.max(3, oldHeight - stats.h);
      result.splice(result.findIndex(p => p.id === 'stats') + 1, 0, quote);
    }
    return result;
  }
  function reorderLayout(layout, id, targetId) {
    const result = normalizeLayout(layout);
    if (id === targetId || !result.some(p => p.id === id) || !result.some(p => p.id === targetId)) return result;
    const from = result.findIndex(p => p.id === id);
    const to = result.findIndex(p => p.id === targetId);
    const [panel] = result.splice(from, 1);
    result.splice(to, 0, panel);
    return result;
  }
  function resizeLayout(layout, id, w, h) {
    return normalizeLayout(normalizeLayout(layout).map(p => p.id === id ? { ...p, w, h } : p));
  }
  function packLayout(layout) {
    const placed = [];
    for (const panel of normalizeLayout(layout).filter(p => !p.hidden)) {
      let found = false;
      for (let y = 0; !found; y++) {
        for (let x = 0; x <= 12 - panel.w; x++) {
          if (placed.some(p => x < p.x + p.w && x + panel.w > p.x && y < p.y + p.h && y + panel.h > p.y)) continue;
          placed.push({ ...panel, x, y });
          found = true;
          break;
        }
      }
    }
    return placed;
  }
  return { normalizeLayout, reorderLayout, resizeLayout, packLayout };
});
