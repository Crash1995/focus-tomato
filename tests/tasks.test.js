const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseTaskInput } = require('../src/renderer/tasks');

test('каждая непустая строка — задача', () => {
  const rows = parseTaskInput('первая\nвторая\nтретья');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].title, 'первая');
  assert.equal(rows[0].done, false);
});

test('пустые строки пропускаются', () => {
  const rows = parseTaskInput('a\n\n\nb\n  \nc');
  assert.equal(rows.length, 3);
});

test('срезает маркеры списка', () => {
  const rows = parseTaskInput('- один\n* два\n• три\n1. четыре\n  2. пять');
  assert.deepEqual(rows.map((r) => r.title), ['один', 'два', 'три', 'четыре', 'пять']);
});

test('распознаёт [ ] и [x]', () => {
  const rows = parseTaskInput('- [ ] открытая\n- [x] сделанная\n- [X] тоже сделанная');
  assert.equal(rows[0].done, false);
  assert.equal(rows[0].title, 'открытая');
  assert.equal(rows[1].done, true);
  assert.equal(rows[1].title, 'сделанная');
  assert.equal(rows[2].done, true);
});

test('обрезает title до 200 символов', () => {
  const long = 'a'.repeat(300);
  const rows = parseTaskInput(long);
  assert.equal(rows[0].title.length, 200);
});

test('лимит 50 строк', () => {
  const many = Array.from({ length: 70 }, (_, i) => `line ${i}`).join('\n');
  const result = parseTaskInput(many);
  assert.equal(result.length, 50);
});

const {
  createTask,
  toggleTask,
  reorderTasks,
  getOpenTodayTasks,
  getDoneTodayTasks,
  formatRemainingTasksForClipboard,
  createTasksForDate,
  getNextOpenTaskOrder,
  getOpenTasksBeforeDate,
  getOpenTaskGroupsBeforeDate,
  moveTaskToDate,
  moveOpenTasksOnDateToDate,
  moveOpenTasksBeforeDate
} = require('../src/renderer/tasks');

test('createTask проставляет id, date, order, createdAt', () => {
  const t = createTask('проверка', '2026-04-24', 3);
  assert.match(t.id, /^t-\d+-[a-z0-9]+$/);
  assert.equal(t.title, 'проверка');
  assert.equal(t.date, '2026-04-24');
  assert.equal(t.order, 3);
  assert.equal(t.done, false);
  assert.equal(typeof t.createdAt, 'number');
  assert.equal(t.completedAt, null);
});

test('createTask c done=true проставляет completedAt', () => {
  const t = createTask('уже сделано', '2026-04-24', 0, true);
  assert.equal(t.done, true);
  assert.equal(typeof t.completedAt, 'number');
});

test('toggleTask переключает done и completedAt', () => {
  const open = createTask('x', '2026-04-24', 0);
  const closed = toggleTask([open], open.id);
  assert.equal(closed[0].done, true);
  assert.equal(typeof closed[0].completedAt, 'number');
  const reopen = toggleTask(closed, open.id);
  assert.equal(reopen[0].done, false);
  assert.equal(reopen[0].completedAt, null);
});

test('reorderTasks перевставляет и перенумеровывает order для даты', () => {
  const date = '2026-04-24';
  const a = createTask('a', date, 0);
  const b = createTask('b', date, 1);
  const c = createTask('c', date, 2);
  const other = createTask('z', '2026-04-23', 0);
  const reordered = reorderTasks([a, b, c, other], c.id, a.id);
  const todayOnly = reordered.filter((t) => t.date === date);
  assert.deepEqual(todayOnly.map((t) => t.title), ['c', 'a', 'b']);
  assert.deepEqual(todayOnly.map((t) => t.order), [0, 1, 2]);
  const otherDay = reordered.find((t) => t.date === '2026-04-23');
  assert.equal(otherDay.order, 0, 'задачи других дней не трогаются');
  assert.equal(reordered[3].id, other.id, 'other-day слот остаётся на исходном индексе');
});

test('reorderTasks: sparse outer layout — other-day задачи стоят на месте', () => {
  const today = '2026-04-24';
  const a = createTask('a', today, 0);
  const b = createTask('b', today, 1);
  const c = createTask('c', today, 2);
  const o1 = createTask('o1', '2026-04-23', 0);
  const o2 = createTask('o2', '2026-04-23', 1);
  const reordered = reorderTasks([a, o1, b, o2, c], c.id, a.id);
  assert.equal(reordered[0].title, 'c');
  assert.equal(reordered[1].id, o1.id);
  assert.equal(reordered[2].title, 'a');
  assert.equal(reordered[3].id, o2.id);
  assert.equal(reordered[4].title, 'b');
});

test('getOpenTodayTasks: фильтр по дате и done=false, сортировка по order', () => {
  const today = '2026-04-24';
  const a = createTask('a', today, 2);
  const b = createTask('b', today, 0);
  const c = createTask('c', today, 1);
  const d = createTask('d', today, 5);
  const done = { ...createTask('x', today, 3), done: true, completedAt: Date.now() };
  const other = createTask('other', '2026-04-23', 0);
  const open = getOpenTodayTasks([a, b, c, d, done, other], today);
  assert.deepEqual(open.map((t) => t.title), ['b', 'c', 'a', 'd']);
});

test('getDoneTodayTasks: фильтр по дате и done=true, сортировка по completedAt DESC', () => {
  const today = '2026-04-24';
  const old = { ...createTask('old', today, 0), done: true, completedAt: 100 };
  const newer = { ...createTask('newer', today, 1), done: true, completedAt: 200 };
  const done = getDoneTodayTasks([old, newer], today);
  assert.deepEqual(done.map((t) => t.title), ['newer', 'old']);
});

test('formatRemainingTasksForClipboard копирует оставшиеся задачи простым списком', () => {
  const tasks = [
    { title: 'задача 1' },
    { title: 'задача 2' }
  ];

  assert.equal(formatRemainingTasksForClipboard(tasks), 'задача 1\nзадача 2');
});

test('createTasksForDate создаёт пачку задач на выбранную дату', () => {
  const rows = [
    { title: 'первая', done: false },
    { title: 'вторая', done: true }
  ];
  const tasks = createTasksForDate(rows, '2026-05-17', 4);

  assert.deepEqual(tasks.map((t) => t.date), ['2026-05-17', '2026-05-17']);
  assert.deepEqual(tasks.map((t) => t.order), [4, 5]);
  assert.equal(tasks[1].done, true);
});

test('getNextOpenTaskOrder возвращает следующий order после максимального открытого', () => {
  const date = '2026-05-17';
  const first = createTask('first', date, 0);
  const later = createTask('later', date, 3);
  const done = { ...createTask('done', date, 9), done: true, completedAt: 100 };
  const other = createTask('other', '2026-05-18', 12);

  assert.equal(getNextOpenTaskOrder([first, later, done, other], date), 4);
});

test('getOpenTasksBeforeDate берёт только открытые задачи до указанной даты', () => {
  const oldOpen = createTask('old open', '2026-05-14', 0);
  const todayOpen = createTask('today open', '2026-05-15', 0);
  const oldDone = { ...createTask('old done', '2026-05-13', 0), done: true, completedAt: 100 };
  const olderOpen = createTask('older open', '2026-05-13', 1);

  const overdue = getOpenTasksBeforeDate([oldOpen, todayOpen, oldDone, olderOpen], '2026-05-15');

  assert.deepEqual(overdue.map((t) => t.title), ['older open', 'old open']);
});

test('getOpenTaskGroupsBeforeDate группирует просроченные открытые задачи по датам', () => {
  const oldOpen = createTask('old open', '2026-05-14', 0);
  const olderFirst = createTask('older first', '2026-05-13', 0);
  const olderSecond = createTask('older second', '2026-05-13', 1);
  const todayOpen = createTask('today open', '2026-05-15', 0);
  const oldDone = { ...createTask('old done', '2026-05-14', 1), done: true, completedAt: 100 };

  const groups = getOpenTaskGroupsBeforeDate([oldOpen, olderFirst, olderSecond, todayOpen, oldDone], '2026-05-15');

  assert.deepEqual(groups.map((group) => group.date), ['2026-05-13', '2026-05-14']);
  assert.deepEqual(groups.map((group) => group.tasks.map((task) => task.title)), [
    ['older first', 'older second'],
    ['old open']
  ]);
});

test('moveTaskToDate переносит открытую задачу на дату и ставит следующий order', () => {
  const targetDate = '2026-05-16';
  const moved = createTask('move me', '2026-05-15', 0);
  const existing = createTask('already there', targetDate, 0);
  const later = createTask('later', targetDate, 1);

  const result = moveTaskToDate([moved, existing, later], moved.id, targetDate);
  const movedResult = result.find((t) => t.id === moved.id);

  assert.equal(movedResult.date, targetDate);
  assert.equal(movedResult.order, 2);
  assert.deepEqual(getOpenTodayTasks(result, targetDate).map((t) => t.title), ['already there', 'later', 'move me']);
});

test('moveTaskToDate не переносит закрытую задачу', () => {
  const done = { ...createTask('done', '2026-05-15', 0), done: true, completedAt: 100 };

  const result = moveTaskToDate([done], done.id, '2026-05-16');

  assert.equal(result[0].date, '2026-05-15');
  assert.equal(result[0].order, 0);
});

test('moveOpenTasksOnDateToDate переносит только открытые задачи выбранной даты', () => {
  const targetDate = '2026-05-16';
  const yesterdayOpen = createTask('yesterday open', '2026-05-15', 0);
  const yesterdayDone = { ...createTask('yesterday done', '2026-05-15', 1), done: true, completedAt: 100 };
  const olderOpen = createTask('older open', '2026-05-14', 0);
  const todayOpen = createTask('today open', targetDate, 0);

  const result = moveOpenTasksOnDateToDate([yesterdayOpen, yesterdayDone, olderOpen, todayOpen], '2026-05-15', targetDate);

  assert.deepEqual(getOpenTodayTasks(result, targetDate).map((t) => t.title), ['today open', 'yesterday open']);
  assert.equal(result.find((t) => t.id === yesterdayDone.id).date, '2026-05-15');
  assert.equal(result.find((t) => t.id === olderOpen.id).date, '2026-05-14');
});

test('moveOpenTasksBeforeDate переносит только открытые просроченные задачи', () => {
  const today = '2026-05-15';
  const oldOpen = createTask('old open', '2026-05-14', 0);
  const olderOpen = createTask('older open', '2026-05-13', 0);
  const oldDone = { ...createTask('old done', '2026-05-14', 1), done: true, completedAt: 100 };
  const todayOpen = createTask('today open', today, 0);
  const tomorrowOpen = createTask('tomorrow open', '2026-05-16', 0);

  const result = moveOpenTasksBeforeDate([oldOpen, olderOpen, oldDone, todayOpen, tomorrowOpen], today, today);

  assert.deepEqual(getOpenTodayTasks(result, today).map((t) => t.title), ['today open', 'older open', 'old open']);
  assert.equal(result.find((t) => t.id === oldDone.id).date, '2026-05-14');
  assert.equal(result.find((t) => t.id === tomorrowOpen.id).date, '2026-05-16');
});
