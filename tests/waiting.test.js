const { test } = require('node:test');
const assert = require('node:assert/strict');
const tasks = require('../src/renderer/tasks');

const today = '2026-10-12';
function waitingTask(title, order = 0) {
  return { ...tasks.createTask(title, null, order), waiting: true };
}

test('waiting tasks form a global list separate from backlog and daily tasks', () => {
  const waiting = waitingTask('Жду ответ');
  const backlog = tasks.createTask('Идея', null, 0);
  const daily = tasks.createTask('На сегодня', today, 0);
  const all = [waiting, backlog, daily];
  assert.deepEqual(tasks.getOpenTodayTasks(all, null), [backlog]);
  assert.deepEqual(tasks.getOpenTodayTasks(all, today), [daily]);
  assert.deepEqual(tasks.getWaitingTasks(all), [waiting]);
  assert.deepEqual(tasks.getOpenTasksBeforeDate(all, '2026-10-20'), [daily]);
});

test('moving to waiting keeps identity and appends without duplicating the task', () => {
  const task = tasks.createTask('Согласовать', today, 3);
  const existing = waitingTask('Жду материал', 5);
  const result = tasks.moveTaskToWaiting([task, existing], task.id);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], { ...task, date: null, waiting: true, order: 6 });
  assert.deepEqual(tasks.getWaitingTasks(result).map(t => t.id), [existing.id, task.id]);
  assert.deepEqual(tasks.getOpenTodayTasks(result, today), []);
  assert.strictEqual(tasks.moveTaskToWaiting(result, task.id), result);
});

test('waiting can return to any date after existing open tasks', () => {
  const waiting = waitingTask('Жду ответ');
  const existing = tasks.createTask('Текущая задача', today, 4);
  const result = tasks.moveTaskToDate([waiting, existing], waiting.id, today);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, waiting.id);
  assert.equal(Boolean(result[0].waiting), false);
  assert.equal(result[0].date, today);
  assert.equal(result[0].order, 5);
  assert.deepEqual(tasks.getWaitingTasks(result), []);
  assert.deepEqual(tasks.getOpenTodayTasks(result, today).map(t => t.id), [existing.id, waiting.id]);
});

test('waiting can move to backlog even though both have no date', () => {
  const waiting = waitingTask('Жду ответ', 7);
  const idea = tasks.createTask('Идея', null, 2);
  const result = tasks.moveTaskToDate([waiting, idea], waiting.id, null);
  assert.equal(Boolean(result[0].waiting), false);
  assert.equal(result[0].order, 3);
  assert.deepEqual(tasks.getWaitingTasks(result), []);
  assert.deepEqual(tasks.getOpenTodayTasks(result, null).map(t => t.id), [idea.id, waiting.id]);
  const returned = tasks.moveTaskToWaiting(result, waiting.id);
  assert.equal(returned[0].order, 0);
  assert.deepEqual(tasks.getOpenTodayTasks(returned, null), [idea]);
});

test('waiting imports remain incomplete even with checked rows', () => {
  const all = tasks.createTasksForDate([{ title: 'Ответ', done: true }, { title: 'Материал', done: false }], null, 4, true);
  assert.deepEqual(all.map(t => t.order), [4, 5]);
  assert.ok(all.every(t => t.waiting === true && t.date === null && !t.done && t.completedAt === null));
  assert.deepEqual(tasks.getWaitingTasks(all), all);
  assert.deepEqual(tasks.getOpenTodayTasks(all, null), []);
  assert.strictEqual(tasks.toggleTask(all, all[0].id)[0], all[0]);
});

test('completed and missing tasks cannot move to waiting', () => {
  const all = [tasks.createTask('Готово', today, 0, true)];
  assert.strictEqual(tasks.moveTaskToWaiting(all, all[0].id), all);
  assert.strictEqual(tasks.moveTaskToWaiting(all, 'missing'), all);
});

test('backlog ordering ignores waiting tasks', () => {
  const waiting = waitingTask('Жду ответ', 99);
  const idea = tasks.createTask('Идея', null, 3);
  assert.equal(tasks.getNextOpenTaskOrder([waiting, idea], null), 4);
  assert.equal(tasks.getNextOpenTaskOrder([waiting, idea], null, true), 100);
});

test('waiting reorder does not change interleaved backlog tasks', () => {
  const a = waitingTask('Первый', 0);
  const b = waitingTask('Второй', 1);
  const idea = tasks.createTask('Идея', null, 8);
  const all = [a, idea, b];
  const result = tasks.reorderTasks(all, b.id, a.id);
  assert.deepEqual(tasks.getWaitingTasks(result).map(t => t.id), [b.id, a.id]);
  assert.deepEqual(tasks.getWaitingTasks(result).map(t => t.order), [0, 1]);
  assert.strictEqual(result[1], idea);
  assert.strictEqual(tasks.reorderTasks(all, a.id, idea.id), all);
});

test('deleting waiting renumbers only waiting, leaving backlog untouched', () => {
  const a = waitingTask('Первый', 0);
  const b = waitingTask('Второй', 1);
  const idea = tasks.createTask('Идея', null, 8);
  const result = tasks.deleteTask([a, idea, b], a.id);
  assert.strictEqual(result[0], idea);
  assert.equal(result[1].order, 0);
  const afterBacklogDelete = tasks.deleteTask([a, idea, b], idea.id);
  assert.deepEqual(afterBacklogDelete, [a, b]);
});
