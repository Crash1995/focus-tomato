const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sendAIRequest } = require('../src/main/openRouterClient');

const request = (fetchImpl) => sendAIRequest({ closedTasks: [], pomodoroCount: 0, apiKey: 'test', fetchImpl });

test('запрос ограничен по времени', async () => {
  let signal = null;
  const reply = await request(async (_url, options) => {
    signal = options.signal;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: ' Отчёт ' } }] }) };
  });
  assert.equal(reply, 'Отчёт');
  assert.ok(signal instanceof AbortSignal);
});

test('таймаут объясняется понятным текстом', async () => {
  await assert.rejects(
    request(async () => { throw new DOMException('timeout', 'TimeoutError'); }),
    { code: 'timeout', message: 'OpenRouter не ответил за 30 секунд. Попробуй ещё раз' }
  );
});
