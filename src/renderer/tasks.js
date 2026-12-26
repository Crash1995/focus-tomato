(function exportTasks(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.FocusForgeTasks = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function createTasks() {
  const MAX_TITLE_LENGTH = 200;
  const MAX_PARSED_ROWS = 50;
  const LIST_MARKER = /^\s*(?:[-*•]|\d+\.)\s+/;
  const CHECKBOX_MARKER = /^\[( |x|X)\]\s*/;

  function parseTaskInput(raw) {
    const lines = String(raw || '').split('\n');
    const result = [];
    for (const rawLine of lines) {
      if (result.length >= MAX_PARSED_ROWS) {
        break;
      }
      let line = rawLine.trim();
      if (!line) {
        continue;
      }
      line = line.replace(LIST_MARKER, '');
      let done = false;
      const checkbox = line.match(CHECKBOX_MARKER);
      if (checkbox) {
        done = checkbox[1].toLowerCase() === 'x';
        line = line.replace(CHECKBOX_MARKER, '');
      }
      line = line.trim();
      if (!line) {
        continue;
      }
      if (line.length > MAX_TITLE_LENGTH) {
        line = line.slice(0, MAX_TITLE_LENGTH);
      }
      result.push({ title: line, done });
    }
    return result;
  }

  function createTask(title, date, order, done = false) {
    const createdAt = Date.now();
    const random = Math.random().toString(36).slice(2, 8);
    return {
      id: `t-${createdAt}-${random}`,
      date,
      title: String(title).slice(0, MAX_TITLE_LENGTH),
      done: date !== null && Boolean(done),
      order,
      createdAt,
      completedAt: date !== null && done ? createdAt : null
    };
  }

  function createTasksForDate(rows, date, startingOrder = 0, waiting = false) {
    return rows.map((row, index) => {
      const task = createTask(row.title, waiting ? null : date, startingOrder + index, row.done);
      return waiting ? { ...task, waiting: true } : task;
    });
  }

  function toggleTask(tasks, id) {
    return tasks.map((task) => {
      if (task.id !== id || task.date === null || task.waiting) {
        return task;
      }
      const nextDone = !task.done;
      return {
        ...task,
        done: nextDone,
        completedAt: nextDone ? Date.now() : null
      };
    });
  }

  function isSameTaskList(task, other) {
    return task.date === other.date && Boolean(task.waiting) === Boolean(other.waiting);
  }

  // Инвариант: задачи одного списка занимают свои же исходные позиции в outer
  // массиве, но в новом порядке (и с перенумерованным order 0..n). Задачи
  // других дней — неподвижны. Не сводить к `tasks.map((t) => byId.get(t.id) || t)`
  // — этот вариант сохраняет позиции same-day задач нетронутыми и ломает
  // drag-intuition + тесты.
  function reorderTasks(tasks, draggedId, targetId) {
    const dragged = tasks.find((t) => t.id === draggedId);
    const target = tasks.find((t) => t.id === targetId);
    if (!dragged || !target || !isSameTaskList(dragged, target)) {
      return tasks;
    }
    const sameDay = tasks
      .filter((t) => isSameTaskList(t, dragged))
      .sort((a, b) => a.order - b.order);
    const withoutDragged = sameDay.filter((t) => t.id !== draggedId);
    const targetIndex = withoutDragged.findIndex((t) => t.id === targetId);
    withoutDragged.splice(targetIndex, 0, dragged);
    const renumbered = withoutDragged.map((t, index) => ({ ...t, order: index }));
    const result = [];
    let sameDayCursor = 0;
    for (const t of tasks) {
      if (isSameTaskList(t, dragged)) {
        result.push(renumbered[sameDayCursor]);
        sameDayCursor += 1;
      } else {
        result.push(t);
      }
    }
    return result;
  }

  function getOpenTodayTasks(tasks, date) {
    return tasks
      .filter((t) => t.date === date && !t.done && !t.waiting)
      .sort((a, b) => a.order - b.order);
  }

  function getDoneTodayTasks(tasks, date) {
    return tasks
      .filter((t) => t.date === date && t.done && !t.waiting)
      .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  }

  function getWaitingTasks(tasks) {
    return tasks
      .filter((t) => t.waiting && !t.done)
      .sort((a, b) => a.order - b.order);
  }

  function formatRemainingTasksForClipboard(tasks) {
    return tasks.map((task) => task.title).join('\n');
  }

  function getOpenTasksBeforeDate(tasks, date) {
    return tasks
      .filter((t) => typeof t.date === 'string' && t.date < date && !t.done && !t.waiting)
      .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
  }

  function getOpenTaskGroupsBeforeDate(tasks, date) {
    const groups = [];
    const groupByDate = new Map();
    for (const task of getOpenTasksBeforeDate(tasks, date)) {
      if (!groupByDate.has(task.date)) {
        const group = { date: task.date, tasks: [] };
        groupByDate.set(task.date, group);
        groups.push(group);
      }
      groupByDate.get(task.date).tasks.push(task);
    }
    return groups;
  }

  function getNextOpenTaskOrder(tasks, date, waiting = false) {
    const open = waiting ? getWaitingTasks(tasks) : getOpenTodayTasks(tasks, date);
    if (!open.length) {
      return 0;
    }
    return Math.max(...open.map((t) => Number.isFinite(t.order) ? t.order : 0)) + 1;
  }

  function moveTaskToWaiting(tasks, id) {
    const target = tasks.find((t) => t.id === id);
    if (!target || target.done || target.waiting) {
      return tasks;
    }
    const nextOrder = getNextOpenTaskOrder(tasks, null, true);
    return tasks.map((task) => (
      task.id === id
        ? { ...task, date: null, waiting: true, order: nextOrder }
        : task
    ));
  }

  function moveTaskToDate(tasks, id, date) {
    const target = tasks.find((t) => t.id === id);
    if (!target || target.done || (target.date === date && !target.waiting)) {
      return tasks;
    }
    const nextOrder = getNextOpenTaskOrder(tasks.filter((t) => t.id !== id), date);
    return tasks.map((task) => {
      if (task.id !== id) return task;
      const { waiting, ...scheduled } = task;
      return { ...scheduled, date, order: nextOrder };
    });
  }

  function moveOpenTasksBeforeDate(tasks, beforeDate, targetDate) {
    const overdue = getOpenTasksBeforeDate(tasks, beforeDate);
    if (!overdue.length) {
      return tasks;
    }
    const overdueIds = new Set(overdue.map((t) => t.id));
    const nextOrderById = new Map();
    let nextOrder = getNextOpenTaskOrder(tasks.filter((t) => !overdueIds.has(t.id)), targetDate);
    for (const task of overdue) {
      nextOrderById.set(task.id, nextOrder);
      nextOrder += 1;
    }
    return tasks.map((task) => (
      nextOrderById.has(task.id)
        ? { ...task, date: targetDate, order: nextOrderById.get(task.id) }
        : task
    ));
  }

  function moveOpenTasksOnDateToDate(tasks, sourceDate, targetDate) {
    const sourceTasks = tasks
      .filter((t) => t.date === sourceDate && !t.done && !t.waiting)
      .sort((a, b) => a.order - b.order);
    if (!sourceTasks.length || sourceDate === targetDate) {
      return tasks;
    }
    const sourceIds = new Set(sourceTasks.map((t) => t.id));
    const nextOrderById = new Map();
    let nextOrder = getNextOpenTaskOrder(tasks.filter((t) => !sourceIds.has(t.id)), targetDate);
    for (const task of sourceTasks) {
      nextOrderById.set(task.id, nextOrder);
      nextOrder += 1;
    }
    return tasks.map((task) => (
      nextOrderById.has(task.id)
        ? { ...task, date: targetDate, order: nextOrderById.get(task.id) }
        : task
    ));
  }

  function updateTaskTitle(tasks, id, title) {
    const trimmed = String(title || '').trim().slice(0, MAX_TITLE_LENGTH);
    if (!trimmed) {
      return tasks;
    }
    return tasks.map((task) => (task.id === id ? { ...task, title: trimmed } : task));
  }

  // Удаляет задачу и перенумеровывает order у незакрытых same-day задач,
  // чтобы инвариант reorderTasks (sparse layout) продолжал держаться.
  function deleteTask(tasks, id) {
    const target = tasks.find((t) => t.id === id);
    if (!target) {
      return tasks;
    }
    const filtered = tasks.filter((t) => t.id !== id);
    const sameDayOpen = filtered
      .filter((t) => isSameTaskList(t, target) && !t.done)
      .sort((a, b) => a.order - b.order);
    const newOrderById = new Map(sameDayOpen.map((t, index) => [t.id, index]));
    return filtered.map((t) => (newOrderById.has(t.id) ? { ...t, order: newOrderById.get(t.id) } : t));
  }

  return {
    MAX_TITLE_LENGTH,
    MAX_PARSED_ROWS,
    parseTaskInput,
    createTask,
    createTasksForDate,
    getNextOpenTaskOrder,
    toggleTask,
    reorderTasks,
    getOpenTodayTasks,
    getDoneTodayTasks,
    getWaitingTasks,
    formatRemainingTasksForClipboard,
    getOpenTasksBeforeDate,
    getOpenTaskGroupsBeforeDate,
    moveTaskToDate,
    moveTaskToWaiting,
    moveOpenTasksOnDateToDate,
    moveOpenTasksBeforeDate,
    updateTaskTitle,
    deleteTask
  };
});
