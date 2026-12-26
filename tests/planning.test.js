const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const tasks = require('../src/renderer/tasks');
const core = require('../src/core/gamification');

function renderer(state) {
  const context = vm.createContext({ window: { FocusForgeTasks: tasks, FocusForgeCore: core,
    FocusForgeHistory: {}, api: { saveData: async (data) => structuredClone(data) } },
    document: { addEventListener() {} }, console, setTimeout, clearTimeout, structuredClone });
  vm.runInContext(fs.readFileSync(require.resolve('../src/app'), 'utf8'), context);
  vm.runInContext(`data = ${JSON.stringify(state)}; selectedDate = '2026-09-19'; todayDate = '2026-09-19'; render = () => {}; showToast = () => {};`, context);
  return context;
}

test('two consecutive next-day moves preserve selected day and append to destination', async () => {
  const context = renderer({ tasks: [tasks.createTask('one', '2026-09-19', 0), tasks.createTask('two', '2026-09-19', 1)], settings: {} });
  await vm.runInContext('onMoveTaskTomorrow(data.tasks[0].id)', context);
  await vm.runInContext('onMoveTaskTomorrow(data.tasks[1].id)', context);
  assert.equal(vm.runInContext('selectedDate', context), '2026-09-19');
  assert.equal(vm.runInContext('data.tasks.every(t => t.date === "2026-09-20")', context), true);
});

test('backlog imports are open, cannot be completed, and do not appear as overdue', () => {
  const [task] = tasks.createTasksForDate([{title: 'idea', done: true}], null);
  assert.equal(task.done, false);
  assert.equal(task.completedAt, null);
  assert.equal(tasks.toggleTask([task], task.id)[0].done, false);
  assert.deepEqual(tasks.getOpenTasksBeforeDate([task], '2026-09-19'), []);
});

test('backlog roundtrip keeps identity and appends to each destination without duplicates', () => {
  const a = tasks.createTask('idea', null, 0);
  const b = tasks.createTask('today', '2026-09-19', 4);
  let result = tasks.moveTaskToDate([a, b], a.id, '2026-09-19');
  assert.equal(result[0].order, 5);
  result = tasks.moveTaskToDate(result, a.id, null);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, a.id);
  assert.equal(result[0].date, null);
  assert.deepEqual(tasks.moveOpenTasksBeforeDate(result, '2026-09-20', '2026-09-21').filter(t => t.date === null), [result[0]]);
});

test('rapid saves do not overwrite newer renderer edits with stale IPC responses', async () => {
  const context = renderer({tasks: [], settings: {}});
  vm.runInContext('window.api.saveData = async value => { const snapshot = structuredClone(value); await new Promise(resolve => setTimeout(resolve, snapshot.tasks.length === 1 ? 20 : 0)); return snapshot; }', context);
  await vm.runInContext(`(async () => {
    data.tasks.push({ id: 'a' }); const first = saveData();
    data.tasks.push({ id: 'b' }); const second = saveData();
    await Promise.all([first, second]);
  })()`, context);
  assert.equal(vm.runInContext('data.tasks.length', context), 2);
});

test('backlog transfer handler preserves backlog tab, current day and XP', async () => {
  const context = renderer({ tasks: [tasks.createTask('idea', null, 0)], stats: { totalXP: 75 }, settings: {} });
  vm.runInContext("activeTab = 'backlog'", context);
  assert.equal(vm.runInContext('typeof onMoveTaskToDate', context), 'function');
  await vm.runInContext("onMoveTaskToDate(data.tasks[0].id, todayDate)", context);
  assert.equal(vm.runInContext('activeTab', context), 'backlog');
  assert.equal(vm.runInContext('data.tasks[0].date', context), '2026-09-19');
  assert.equal(vm.runInContext('data.stats.totalXP', context), 75);
});

test('waiting transfer and return handlers preserve selected date, tab and XP', async () => {
  const context = renderer({ tasks: [tasks.createTask('Ответ', '2026-09-19', 0)], stats: { totalXP: 75 }, settings: {} });
  assert.equal(vm.runInContext('typeof onMoveTaskToWaiting', context), 'function');
  await vm.runInContext('onMoveTaskToWaiting(data.tasks[0].id)', context);
  assert.equal(vm.runInContext('data.tasks[0].waiting', context), true);
  assert.equal(vm.runInContext('activeTab', context), 'open');
  vm.runInContext("activeTab = 'waiting'; selectedDate = '2026-09-20'", context);
  await vm.runInContext("onMoveTaskToDate(data.tasks[0].id, todayDate)", context);
  assert.equal(vm.runInContext('activeTab', context), 'waiting');
  assert.equal(vm.runInContext('selectedDate', context), '2026-09-20');
  assert.equal(vm.runInContext('data.tasks[0].date', context), '2026-09-19');
  assert.equal(vm.runInContext('Boolean(data.tasks[0].waiting)', context), false);
  assert.equal(vm.runInContext('data.stats.totalXP', context), 75);
});

test('adding checked tasks in waiting does not grant XP or create daily tasks', async () => {
  const context = renderer({ tasks: [], stats: { totalXP: 75 }, settings: {} });
  vm.runInContext("activeTab = 'waiting'; elements.tasksInlineInput = { value: '- [x] Жду ответ' }; elements.tasksBulkInput = { value: '- [x] Жду материал' };", context);
  await vm.runInContext("onInlineKeydown({ key: 'Enter', preventDefault() {} })", context);
  await vm.runInContext('onBulkSubmit()', context);
  assert.equal(vm.runInContext('data.tasks.length', context), 2);
  assert.equal(vm.runInContext('data.tasks.every(t => t.waiting && t.date === null && !t.done)', context), true);
  assert.equal(vm.runInContext('data.tasks[1].order', context), 1);
  assert.equal(vm.runInContext('data.stats.totalXP', context), 75);
});

test('copying waiting includes only its tasks, regardless of selected date', async () => {
  const context = renderer({ tasks: [
    { ...tasks.createTask('Жду ответ', null, 0), waiting: true },
    tasks.createTask('Идея', null, 0), tasks.createTask('На день', '2026-09-19', 0)
  ], settings: {} });
  vm.runInContext("activeTab = 'waiting'; window.api.copyToClipboard = async text => { window.copied = text; }", context);
  await vm.runInContext('copyRemainingTasks()', context);
  assert.equal(vm.runInContext('window.copied', context), 'Жду ответ');
});
