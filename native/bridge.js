/* Мост для нативной оболочки: тот же window.api, что даёт src/preload.js в Electron.
   scripts/build-native.sh оборачивает файл в функцию и передаёт сюда modules —
   исходники dataStore.js и openRouterClient.js, чтобы логика жила в одном месте. */
const callHost = async (name, payload = {}) => {
  const reply = await window.webkit.messageHandlers.host.postMessage({ name, ...payload });
  if (reply?.error) {
    throw Object.assign(new Error(reply.error.message), reply.error);
  }
  return reply?.value ?? null;
};

// Ровно те функции Node, которыми пользуется dataStore.js. Папку знает только Swift.
const nodeModules = {
  'node:path': { join: (...parts) => parts.join('/') },
  'node:fs/promises': {
    mkdir: () => callHost('data.prepare'),
    readFile: (file) => callHost('data.read', { file }),
    writeFile: (file, text) => callHost('data.write', { file, text }),
    rename: (from, to) => callHost('data.rename', { from, to }),
    readdir: () => callHost('data.list'),
    unlink: (file) => callHost('data.removeBackup', { file })
  }
};

function loadModule(name) {
  const module = { exports: {} };
  modules[name](module, module.exports, (dependency) => nodeModules[dependency]);
  return module.exports;
}

const store = loadModule('dataStore').createDataStore('data');
const { sendAIRequest } = loadModule('openRouterClient');

// Запрос уходит из Swift: адрес и таймаут заданы там, страница передаёт только ключ и текст.
async function fetchViaHost(_url, { headers, body }) {
  const { status, text } = await callHost('ai.request', { authorization: headers.Authorization, body });
  return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(text) };
}

let hostTick = () => {};
window.focusForgeHostTick = () => hostTick();

window.api = {
  loadData: store.loadData,
  saveData: store.saveData,
  takeNotices: async () => store.takeNotices(),
  getOpenRouterConfig: async () => ({ hasEnvAPIKey: false, defaultModel: 'openai/gpt-4o-mini' }),
  sendAIRequest: (closedTasks, pomodoroCount, apiKey) =>
    sendAIRequest({ closedTasks, pomodoroCount, apiKey, fetchImpl: fetchViaHost }),
  copyToClipboard: (text) => callHost('clipboard.copy', { text: String(text || '') }),
  setTimerState: (state) => callHost('timer.state', { endTime: state?.endTime ?? 0 }),
  getSleptMs: () => callHost('timer.slept'),
  notifyTimerFinished: (mode) => callHost('timer.finished', { mode }),
  onHostTick: (callback) => { hostTick = callback; },
  openExternal: (url) => callHost('external.open', { url }),
  minimizeWindow: () => callHost('window.minimize'),
  closeWindow: () => callHost('window.close')
};

document.documentElement.classList.add('native-shell');
