(function exportHistory(root, factory) {
  const isCommonJS = typeof module === 'object' && module.exports;
  const { TASK_XP } = isCommonJS ? require('../core/gamification') : root.FocusForgeCore;
  const api = factory(TASK_XP);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.FocusForgeHistory = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function createHistory(TASK_XP) {

  function aggregateDayStats(tasks, sessions, date) {
    const dayTasks = tasks.filter((t) => t.date === date);
    const closed = dayTasks.filter((t) => t.done).length;
    const total = dayTasks.length;
    const daySessions = sessions.filter((s) => s.date === date);
    const pomodoros = daySessions.length;
    // Старые сессии хранят свой XP, в новых он нулевой: XP дают закрытые задачи.
    const sessionXP = daySessions.reduce((sum, s) => sum + (s.xp || 0), 0);
    const xp = sessionXP + closed * TASK_XP;
    return { date, closed, total, pomodoros, xp };
  }

  function getHistoryDays(tasks, sessions, anchorDate, daysCount) {
    const dates = [];
    const anchor = new Date(`${anchorDate}T12:00:00`);
    for (let offset = daysCount - 1; offset >= 0; offset -= 1) {
      const date = new Date(anchor);
      date.setDate(anchor.getDate() - offset);
      dates.push(formatDateKey(date));
    }
    return dates.map((d) => aggregateDayStats(tasks, sessions, d));
  }

  function formatDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  return {
    aggregateDayStats,
    getHistoryDays
  };
});
