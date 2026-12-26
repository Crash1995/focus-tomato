(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FocusForgeDaily = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const list = value => Array.isArray(value) ? value : [];
  function addDaily(tasks, title, id) {
    title = String(title || '').trim().slice(0, 200);
    return title ? [...list(tasks), { id, title, completedDates: [] }] : list(tasks);
  }
  function openDaily(tasks, date) {
    return list(tasks).filter(task => !list(task.completedDates).includes(date));
  }
  function completeDaily(tasks, id, date) {
    return list(tasks).map(task => task.id === id && !list(task.completedDates).includes(date)
      ? { ...task, completedDates: [...list(task.completedDates), date] } : task);
  }
  return { addDaily, openDaily, completeDaily };
});
