const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('./helpers/appHarness');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

test('помидоры попадают на день, когда начаты, даже если приложение не закрывали', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.data.sessions[0].date, '2026-12-21');

  await app.clock.advance(24 * HOUR);
  await app.click('pomodoroAgainButton');
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.data.sessions[0].date, '2026-12-22');
  assert.equal(app.elements.todaySessionsText.textContent, 'Сессий: 1');
});

test('помидор через полночь остаётся во вчерашнем дне, пауза дату не меняет', async () => {
  const app = await startApp({ now: '2026-12-21T23:50:00' });
  await app.click('startPauseButton');
  await app.clock.advance(5 * MINUTE);
  await app.click('startPauseButton');
  await app.clock.advance(10 * MINUTE);
  await app.click('startPauseButton');
  await app.clock.advance(20 * MINUTE);
  assert.equal(app.data.sessions.length, 1);
  assert.equal(app.data.sessions[0].date, '2026-12-21');
});

test('четыре дня по четыре помидора без перезапуска дают стрик', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  for (let day = 0; day < 3; day += 1) {
    for (let index = 0; index < 4; index += 1) {
      await app.click(day + index === 0 ? 'startPauseButton' : 'pomodoroAgainButton');
      await app.clock.advance(25 * MINUTE);
    }
    await app.clock.advance(24 * HOUR - 100 * MINUTE);
  }
  assert.equal(app.data.stats.currentStreak, 3);
});

test('сон не засчитывается: таймер встаёт на паузу с остатком на момент засыпания', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(10 * MINUTE);
  await app.sleep(8 * HOUR);
  await app.clock.advance(3000);
  assert.equal(app.data.sessions.length, 0);
  assert.equal(app.elements.startPauseButton.textContent, 'Старт');
  assert.match(app.elements.timerTime.textContent, /^(15:00|14:59)$/);

  await app.click('startPauseButton');
  await app.clock.advance(15 * MINUTE);
  assert.equal(app.data.sessions.length, 1);
});

test('задержка тиков в скрытом окне без сна не мешает засчитать помидор', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  app.clock.jump(25 * MINUTE);
  await app.clock.advance(1000);
  assert.equal(app.data.sessions.length, 1);
});

test('перерыв можно пропустить', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  await app.click('pomodoroBreakButton');
  assert.equal(app.elements.modeText.textContent, 'Отдых');
  assert.equal(app.elements.resetButton.textContent, 'Пропустить');
  await app.click('resetButton');
  assert.equal(app.elements.modeText.textContent, 'Работа');
  assert.equal(app.elements.timerTime.textContent, '25:00');
  assert.equal(app.elements.resetButton.textContent, 'Сброс');
});

test('окно «Помидор готов» закрывается кнопкой и Escape без нового отсчёта', async () => {
  for (const close of [(app) => app.click('pomodoroFinishButton'), (app) => app.pressKey('Escape')]) {
    const app = await startApp({ now: '2026-12-21T10:00:00' });
    await app.click('startPauseButton');
    await app.clock.advance(25 * MINUTE);
    assert.equal(app.isHidden('pomodoroDoneModal'), false);
    await close(app);
    assert.equal(app.isHidden('pomodoroDoneModal'), true);
    assert.equal(app.elements.timerTime.textContent, '25:00');
    assert.equal(app.elements.startPauseButton.textContent, 'Старт');
  }
});

test('сохранение настроек не сбрасывает начатый отрезок', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(20 * MINUTE);
  await app.click('startPauseButton');
  await app.click('settingsButton');
  await app.click('saveSettingsButton');
  assert.equal(app.elements.timerTime.textContent, '05:00');
});

test('новая длительность применяется сразу, если отрезок ещё не начат', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('settingsButton');
  // selectedWorkDuration меняют кнопки выбора, здесь достаточно исходных данных.
  app.data.settings.workDuration = 45;
  await app.click('settingsButton');
  await app.click('saveSettingsButton');
  assert.equal(app.elements.timerTime.textContent, '45:00');
});

test('оболочка узнаёт о старте, паузе и конце отрезка', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  const running = app.host.timerStates.at(-1);
  assert.equal(running.mode, 'work');
  assert.equal(running.endTime, new Date('2026-12-21T10:25:00').getTime());
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.host.timerStates.at(-1), null);
  assert.deepEqual(app.host.finished, ['work']);
  await app.click('pomodoroBreakButton');
  await app.clock.advance(5 * MINUTE);
  assert.deepEqual(app.host.finished, ['work', 'break']);
});

test('помидор, доделанный утром после долгой паузы, относится к сегодняшнему дню', async () => {
  const app = await startApp({ now: '2026-12-21T23:30:00' });
  await app.click('startPauseButton');
  await app.clock.advance(MINUTE);
  await app.sleep(9 * HOUR);
  await app.clock.advance(3000);
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.data.sessions[0].date, '2026-12-22');
  assert.equal(app.elements.todaySessionsText.textContent, 'Сессий: 1');
});

test('четвёртый помидор через полночь сохраняет стрик', async () => {
  const date = '2026-12-21';
  const app = await startApp({
    now: '2026-12-21T23:50:00',
    data: {
      sessions: [1, 2, 3].map((hour) => ({ date, time: `1${hour}:00`, xp: 0 })),
      stats: { currentStreak: 7, bestStreak: 7, lastActiveDate: date }
    }
  });
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.data.stats.currentStreak, 8);
  assert.equal(app.elements.streakText.textContent, '🔥 8 дней');
});

test('брошенный через полночь помидор не задерживает пересчёт стрика', async () => {
  const app = await startApp({
    now: '2026-12-21T23:50:00',
    data: { stats: { currentStreak: 7, bestStreak: 7, lastActiveDate: '2026-12-21' } }
  });
  await app.click('startPauseButton');
  await app.clock.advance(15 * MINUTE);
  await app.click('resetButton');
  await app.clock.advance(MINUTE);
  assert.equal(app.data.stats.currentStreak, 0);
  assert.equal(app.data.stats.lastActiveDate, '2026-12-22');
});

test('сон во время перерыва засчитывается как отдых', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  await app.click('pomodoroBreakButton');
  await app.sleep(20 * MINUTE);
  await app.clock.advance(1000);
  assert.equal(app.elements.modeText.textContent, 'Работа');
  assert.equal(app.elements.timerTime.textContent, '25:00');
});

test('сообщение о сне ждёт пользователя и исчезает при продолжении', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(MINUTE);
  await app.sleep(HOUR);
  await app.clock.advance(10 * MINUTE);
  assert.equal(app.isHidden('toast'), false);
  assert.match(app.elements.toast.textContent, /Mac спал/);
  await app.click('startPauseButton');
  assert.equal(app.isHidden('toast'), true);
});

test('«Старт» под окном «Помидор готов» не засчитывает лишний помидор', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  await app.clock.advance(25 * MINUTE);
  await app.click('startPauseButton');
  await app.clock.advance(5000);
  assert.equal(app.data.sessions.length, 1);
});

test('звук включается только на время сигнала', async () => {
  const app = await startApp({ now: '2026-12-21T10:00:00' });
  await app.click('startPauseButton');
  assert.equal(app.host.audioState(), 'suspended');
  await app.clock.advance(25 * MINUTE);
  assert.equal(app.host.audioState(), 'running');
  await app.clock.advance(10_000);
  assert.equal(app.host.audioState(), 'suspended');
});
