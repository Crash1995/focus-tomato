const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('Daily repeats by local day without accumulating missed occurrences', () => {
  assert.ok(fs.existsSync(require('node:path').join(__dirname, '../src/renderer/daily.js')), 'Daily module exists');
  const { addDaily, completeDaily, openDaily } = require('../src/renderer/daily');
  const tasks = addDaily(undefined, '  Читать  ', 'one');
  assert.equal(tasks[0].title, 'Читать');
  const done = completeDaily(tasks, 'one', '2026-09-28');
  assert.equal(openDaily(done, '2026-09-28').length, 0);
  assert.equal(openDaily(done, '2026-09-29').length, 1);
  assert.equal(openDaily(done, '2026-10-10').length, 1);
  assert.equal(openDaily(tasks, '2026-09-28').length, 1);
  assert.deepEqual(completeDaily(done, 'one', '2026-09-28'), done);
  assert.deepEqual(addDaily(tasks, '   ', 'two'), tasks);
});

test('Daily survives the existing data store without altering ordinary tasks', async () => {
  const { createDataStore } = require('../src/main/dataStore');
  const fsp = require('node:fs/promises');
  const dir = await fsp.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'daily-test-'));
  const store = createDataStore(dir);
  const data = await store.loadData();
  data.settings.daily = [{id:'one',title:'Читать',completedDates:['2026-09-28']}];
  await store.saveData(data);
  assert.deepEqual((await store.loadData()).settings.daily, data.settings.daily);
  assert.deepEqual((await store.loadData()).tasks, []);
});
