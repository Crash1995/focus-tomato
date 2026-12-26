/* Layout changes only position existing DOM nodes: the running timer and inputs stay alive. */
window.initializeWorkspace = function initializeWorkspace(initialLayout, persist) {
  const { normalizeLayout, reorderLayout, resizeLayout, packLayout } = window.FocusForgeLayout;
  const grid = document.getElementById('workspace');
  const toggle = document.getElementById('layoutToggle');
  const toolbar = document.getElementById('layoutToolbar');
  let layout = normalizeLayout(initialLayout);
  let editing = false;
  let draggedPanel = null;
  let resizing = false;
  const panels = new Map([...grid.querySelectorAll('[data-panel]')].map(el => [el.dataset.panel, el]));
  const labels = { timer: 'Таймер', tasks: 'Задачи', stats: 'Уровень и история', quote: 'Цитата', daily: 'Daily' };

  const moduleButtons = new Map();
  const animations = new Map();
  const empty = document.createElement('p');
  empty.className = 'workspace-empty hidden';
  empty.textContent = 'Все модули скрыты. Верни нужные через настройку вида.';
  grid.append(empty);
  for (const [id, label] of Object.entries(labels)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'module-toggle';
    button.textContent = label;
    button.dataset.module = id;
    button.addEventListener('click', () => setVisible(id, Boolean(layout.find(p => p.id === id).hidden)));
    document.getElementById('layoutModules').append(button);
    moduleButtons.set(id, button);
  }
  function setVisible(id, visible) {
    if (draggedPanel) clearDrag();
    layout = normalizeLayout(layout.map(p => p.id === id ? { ...p, hidden: !visible } : p));
    draw(layout, true);
    save();
    moduleButtons.get(id).focus();
  }
  function draw(value = layout, animate = false) {
    const before = new Map();
    panels.forEach((el, id) => {
      if (!el.hidden) before.set(id, el.getBoundingClientRect());
      animations.get(id)?.cancel();
    });
    for (const p of value) {
      panels.get(p.id).hidden = Boolean(p.hidden);
      moduleButtons.get(p.id).setAttribute('aria-pressed', String(!p.hidden));
      moduleButtons.get(p.id).title = (p.hidden ? 'Добавить: ' : 'Убрать: ') + labels[p.id];
    }
    empty.classList.toggle('hidden', value.some(p => !p.hidden));
    for (const p of packLayout(value)) {
      const el = panels.get(p.id);
      el.style.gridColumn = `${p.x + 1} / span ${p.w}`;
      el.style.gridRow = `${p.y + 1} / span ${p.h}`;
      el.querySelector('.panel-size').textContent = `${p.w} × ${p.h}`;
    }
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      panels.forEach((el, id) => {
        if (el.hidden) return;
        const old = before.get(id);
        const next = el.getBoundingClientRect();
        const frames = old
          ? [{ transform: `translate(${old.left - next.left}px, ${old.top - next.top}px)` }, { transform: 'none' }]
          : [{ opacity: 0 }, { opacity: 1 }];
        animations.set(id, el.animate(frames, { duration: 180, easing: 'ease-out' }));
      });
    }
  }
  function save() { persist(layout.map(p => ({ ...p }))).catch(() => {}); }
  function clearDrag(animate = false) {
    draggedPanel = null;
    grid.classList.remove('panel-dragging');
    panels.forEach(el => el.classList.remove('panel-drop-target', 'panel-drag-source'));
    draw(layout, animate === true);
  }
  for (const [id, panel] of panels) {
    const header = document.createElement('div');
    header.className = 'panel-header';
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'panel-handle';
    handle.textContent = `⠿ ${labels[id]}`;
    handle.setAttribute('aria-label', `Переместить модуль ${labels[id]}`);
    handle.title = 'Перетащи на другой модуль; клавиши ← → меняют порядок';
    const size = document.createElement('span');
    size.className = 'panel-size';
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.className = 'panel-hide';
    hide.textContent = '×';
    hide.title = 'Убрать модуль';
    hide.setAttribute('aria-label', 'Убрать модуль ' + labels[id]);
    hide.addEventListener('click', () => setVisible(id, false));
    header.append(handle, size, hide);
    panel.prepend(header);
    const resize = document.createElement('button');
    resize.type = 'button';
    resize.className = 'panel-resize';
    resize.textContent = '◢';
    resize.setAttribute('aria-label', `Размер модуля ${labels[id]}`);
    resize.title = 'Потяни за угол или используй стрелки для изменения ширины и высоты';
    panel.append(resize);
    handle.addEventListener('dragstart', event => {
      if (!editing || resizing) { event.preventDefault(); return; }
      draggedPanel = id;
      event.dataTransfer.setData('application/x-focusforge-panel', id);
      event.dataTransfer.effectAllowed = 'move';
      grid.classList.add('panel-dragging');
      panel.classList.add('panel-drag-source');
    });
    handle.addEventListener('dragend', () => { if (draggedPanel) clearDrag(); });
    panel.addEventListener('dragover', event => {
      if (!draggedPanel || draggedPanel === id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      panels.forEach(el => el.classList.toggle('panel-drop-target', el === panel));
      // Highlight the destination without moving it from under the pointer.
    });
    panel.addEventListener('dragleave', event => {
      if (!panel.contains(event.relatedTarget)) panel.classList.remove('panel-drop-target');
    });
    panel.addEventListener('drop', event => {
      if (!draggedPanel || draggedPanel === id) return;
      event.preventDefault();
      layout = reorderLayout(layout, draggedPanel, id);
      clearDrag(true);
      save();
    });
    handle.addEventListener('keydown', event => {
      if (!editing || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const visible = layout.filter(p => !p.hidden);
      const index = visible.findIndex(p => p.id === id);
      const target = visible[index + (event.key === 'ArrowLeft' ? -1 : 1)];
      if (target) { layout = reorderLayout(layout, id, target.id); draw(layout, true); save(); }
    });
    resize.addEventListener('keydown', event => {
      if (!editing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const p = layout.find(p => p.id === id);
      layout = resizeLayout(layout, id, p.w + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0), p.h + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0));
      draw(); save();
    });
    resize.addEventListener('pointerdown', event => {
      if (!editing || event.button !== 0) return;
      event.preventDefault();
      resizing = true;
      resize.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, layout, panel: layout.find(p => p.id === id) };
      const style = getComputedStyle(grid);
      const stepX = (grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + parseFloat(style.columnGap)) / 12;
      const stepY = parseFloat(style.gridAutoRows) + parseFloat(style.rowGap);
      const move = e => {
        layout = resizeLayout(start.layout, id, start.panel.w + Math.round((e.clientX - start.x) / stepX), start.panel.h + Math.round((e.clientY - start.y) / stepY));
        draw();
      };
      const finish = e => {
        if (!resizing) return;
        resizing = false;
        if (e.type === 'pointercancel') layout = start.layout;
        resize.removeEventListener('pointermove', move);
        resize.removeEventListener('pointerup', finish);
        resize.removeEventListener('pointercancel', finish);
        resize.removeEventListener('lostpointercapture', finish);
        draw(); save();
      };
      resize.addEventListener('pointermove', move);
      resize.addEventListener('pointerup', finish);
      resize.addEventListener('pointercancel', finish);
      resize.addEventListener('lostpointercapture', finish);
    });
  }
  toggle.addEventListener('click', () => {
    editing = !editing;
    grid.classList.toggle('is-editing-layout', editing);
    toolbar.classList.toggle('hidden', !editing);
    toggle.title = editing ? 'Завершить настройку вида' : 'Настроить вид';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(editing));
    panels.forEach(el => { el.querySelector('.panel-handle').draggable = editing; });
    clearDrag();
  });
  document.getElementById('layoutReset').addEventListener('click', () => { layout = normalizeLayout(null); draw(); save(); });
  document.getElementById('layoutStack').addEventListener('click', () => {
    const hidden = new Set(layout.filter(p => p.hidden).map(p => p.id));
    layout = normalizeLayout([{ id: 'tasks', w: 8, h: 13 }, { id: 'timer', w: 4, h: 5 }, { id: 'stats', w: 4, h: 5 }, { id: 'quote', w: 4, h: 3 }]);
    layout = normalizeLayout(layout.map(p => ({ ...p, hidden: hidden.has(p.id) })));
    draw(layout, true); save();
  });
  draw();
};
