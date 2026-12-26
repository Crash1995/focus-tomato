const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDataStore } = require('../src/main/dataStore');

async function withDirectory(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ff-recovery-'));
  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const readXP = async (file) => JSON.parse(await fs.readFile(file, 'utf8')).stats.totalXP;
const filesLike = async (dir, prefix) => (await fs.readdir(dir)).filter((name) => name.startsWith(prefix)).sort();
const withXP = (data, totalXP) => ({ ...data, stats: { ...data.stats, totalXP } });

for (const [label, broken] of [['обрезанный', '{"sessions": ['], ['пустой', ''], ['null', 'null'], ['чужой', '{"a":1}']]) {
  test(`${label} data.json восстанавливается из копии и не теряется`, () => withDirectory(async (dir) => {
    let now = new Date('2026-12-21T10:00:00');
    const first = createDataStore(dir, { now: () => now });
    await first.saveData(withXP(await first.loadData(), 500));
    now = new Date('2026-12-22T10:00:00');
    await createDataStore(dir, { now: () => now }).loadData();
    await fs.writeFile(path.join(dir, 'data.json'), broken);

    const store = createDataStore(dir, { now: () => now });
    assert.equal((await store.loadData()).stats.totalXP, 500);
    const corrupt = await filesLike(dir, 'data.corrupt-');
    assert.deepEqual(store.takeNotices(), [{ type: 'restored', file: corrupt[0], backup: 'data.backup-2026-12-22.json' }]);
    assert.deepEqual(store.takeNotices(), [], 'сообщение показывается один раз');
    assert.equal(await readXP(path.join(dir, 'data.json')), 500);
    assert.equal(corrupt.length, 1);
    assert.equal(await fs.readFile(path.join(dir, corrupt[0]), 'utf8'), broken);
  }));
}

test('если свежая копия тоже испорчена, берётся предыдущая', () => withDirectory(async (dir) => {
  const good = (xp) => JSON.stringify({ sessions: [], tasks: [], stats: { totalXP: xp } });
  await fs.writeFile(path.join(dir, 'data.json'), '{');
  await fs.writeFile(path.join(dir, 'data.backup-2026-12-20.json'), good(20));
  await fs.writeFile(path.join(dir, 'data.backup-2026-12-21.json'), '{');
  assert.equal((await createDataStore(dir).loadData()).stats.totalXP, 20);
}));

test('без копии битый файл сохраняется рядом, а приложение стартует с чистыми данными', () => withDirectory(async (dir) => {
  await fs.writeFile(path.join(dir, 'data.json'), '{');
  const store = createDataStore(dir);
  assert.deepEqual((await store.loadData()).tasks, []);
  assert.equal(store.takeNotices()[0].type, 'reset');
  assert.equal((await filesLike(dir, 'data.corrupt-')).length, 1);
}));

test('первый запуск и обычная загрузка проходят без сообщений', () => withDirectory(async (dir) => {
  for (let launch = 0; launch < 2; launch += 1) {
    const store = createDataStore(dir);
    await store.saveData(await store.loadData());
    assert.deepEqual(store.takeNotices(), []);
  }
}));

test('копия снимается раз в день, даже если приложение не перезапускали', () => withDirectory(async (dir) => {
  let now = new Date('2026-12-21T10:00:00');
  const store = createDataStore(dir, { now: () => now });
  const data = await store.loadData();
  await store.saveData(withXP(data, 200));
  now = new Date('2026-12-22T09:00:00');
  await store.saveData(withXP(data, 300));
  assert.equal(await readXP(path.join(dir, 'data.backup-2026-12-22.json')), 200, 'состояние на конец прошлого дня');
  assert.equal(await readXP(path.join(dir, 'data.json')), 300);
}));

test('повторный запуск не перезаписывает копию этого дня', () => withDirectory(async (dir) => {
  const now = () => new Date('2026-12-21T10:00:00');
  const good = JSON.stringify({ sessions: [], tasks: [{ id: 't' }], stats: { totalXP: 900 } });
  await fs.writeFile(path.join(dir, 'data.json'), good);
  await createDataStore(dir, { now }).loadData();
  await fs.writeFile(path.join(dir, 'data.json'), '{"sessions":[]}');
  await createDataStore(dir, { now }).loadData();
  assert.equal(await readXP(path.join(dir, 'data.backup-2026-12-21.json')), 900);
}));

test('хранятся последние семь копий', () => withDirectory(async (dir) => {
  let day = 1;
  const store = createDataStore(dir, { now: () => new Date(2026, 11, day, 10) });
  const data = await store.loadData();
  await fs.writeFile(path.join(dir, 'data.backup-notes.json'), 'чужой файл');
  for (; day <= 10; day += 1) await store.saveData(withXP(data, day));
  const names = await filesLike(dir, 'data.backup-2026');
  assert.equal(names.length, 7);
  assert.equal(names[0], 'data.backup-2026-12-04.json');
  assert.equal((await filesLike(dir, 'data.backup-notes')).length, 1, 'посторонние файлы не удаляются');
}));

test('сбой резервной копии не мешает открыть и сохранить данные', () => withDirectory(async (dir) => {
  const now = () => new Date('2026-12-21T10:00:00');
  await fs.writeFile(path.join(dir, 'data.json'), JSON.stringify({ sessions: [], tasks: [], stats: { totalXP: 5 } }));
  // Папка на месте временного файла копии: запись в неё гарантированно падает.
  await fs.mkdir(path.join(dir, 'data.backup-2026-12-21.json.tmp'));
  const store = createDataStore(dir, { now });
  const data = await store.loadData();
  assert.equal(data.stats.totalXP, 5);
  await store.saveData(withXP(data, 6));
  await store.saveData(withXP(data, 7));
  assert.equal(await readXP(path.join(dir, 'data.json')), 7);
  assert.deepEqual(store.takeNotices().map((notice) => notice.type), ['backup-failed'], 'сообщаем один раз');
}));

test('изменения другой копии программы не стираются молча', () => withDirectory(async (dir) => {
  const mine = createDataStore(dir);
  const data = await mine.loadData();
  const foreign = JSON.stringify({ sessions: [], tasks: [{ id: 'чужая' }] });
  await fs.writeFile(path.join(dir, 'data.json'), foreign);
  await mine.saveData(withXP(data, 10));
  const [conflict] = await filesLike(dir, 'data.conflict-');
  assert.equal(await fs.readFile(path.join(dir, conflict), 'utf8'), foreign);
  assert.deepEqual(mine.takeNotices(), [{ type: 'conflict', file: conflict }]);
  await mine.saveData(withXP(data, 11));
  assert.equal((await filesLike(dir, 'data.conflict-')).length, 1);
}));
