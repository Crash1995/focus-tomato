const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  applyTaskToggleXP,
  TASK_XP,
  LEVELS,
  getLevel,
  getLevelProgress
} = require('../src/core/gamification');

test('закрытие задачи даёт +25 XP', () => {
  const next = applyTaskToggleXP(100, true);
  assert.equal(next, 125);
});

test('открытие задачи обратно снимает 25 XP', () => {
  const next = applyTaskToggleXP(100, false);
  assert.equal(next, 75);
});

test('XP не уходит в минус', () => {
  const next = applyTaskToggleXP(10, false);
  assert.equal(next, 0);
});

test('TASK_XP = 25', () => {
  assert.equal(TASK_XP, 25);
});

test('getLevel всё ещё работает', () => {
  assert.equal(getLevel(0).level, 1);
  assert.equal(getLevel(350).level, 3);
  assert.equal(getLevel(100).name, 'Фокусёр');
  assert.equal(getLevel(350).name, 'Продуктивщик');
});

test('прокачка содержит 100 уровней', () => {
  assert.equal(LEVELS.length, 100);
  assert.equal(LEVELS[0].level, 1);
  assert.equal(LEVELS.at(-1).level, 100);
});

test('пороги уровней растут как MMO-кривая', () => {
  const gaps = LEVELS.slice(1).map((level, index) => level.xpFrom - LEVELS[index].xpFrom);

  assert.ok(gaps.every((gap) => gap > 0));
  assert.ok(gaps.every((gap) => gap % TASK_XP === 0));
  assert.ok(gaps.at(-1) > gaps[0] * 20);
});

test('getLevel держит максимальный уровень после Lvl 100', () => {
  const maxLevelXP = LEVELS.at(-1).xpFrom;

  assert.equal(getLevel(maxLevelXP).level, 100);
  assert.equal(getLevel(maxLevelXP + 100000).level, 100);
});

test('getLevelProgress показывает прогресс до следующего уровня и максимум', () => {
  const levelTwoXP = LEVELS[1].xpFrom;
  const levelThreeXP = LEVELS[2].xpFrom;

  assert.deepEqual(getLevelProgress(levelTwoXP + 25), {
    current: 25,
    required: levelThreeXP - levelTwoXP,
    nextLevel: 3
  });

  assert.deepEqual(getLevelProgress(LEVELS.at(-1).xpFrom), {
    current: 0,
    required: 0,
    nextLevel: null
  });
});
