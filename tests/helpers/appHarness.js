// Запускает настоящий src/app.js в node:vm с управляемыми часами и минимальным DOM.
// Нужен для проверки таймера: реальные минуты, полночь и сон в тестах не ждём.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '..', '..', 'src');
const SCRIPTS = [
  'renderer/daily.js',
  'renderer/tasks.js',
  'core/gamification.js',
  'renderer/history.js',
  'app.js'
];

function createElement() {
  const classes = new Set();
  const listeners = {};
  const children = new Map();
  const element = {
    style: {},
    dataset: {},
    value: '',
    textContent: '',
    innerHTML: '',
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : force;
        if (next) classes.add(name);
        else classes.delete(name);
      }
    },
    addEventListener: (type, handler) => { (listeners[type] ||= []).push(handler); },
    emit: (type, event = {}) => Promise.all((listeners[type] || []).map((handler) => handler({ preventDefault() {}, ...event }))),
    querySelector: (selector) => {
      if (!children.has(selector)) children.set(selector, createElement());
      return children.get(selector);
    },
    setAttribute() {},
    appendChild() {},
    append() {},
    replaceChildren() {},
    focus() {}
  };
  return element;
}

function createClock(startISO) {
  let now = new Date(startISO).getTime();
  let nextId = 1;
  const jobs = new Map();
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length) super(...args);
      else super(now);
    }
    static now() { return now; }
  }
  const schedule = (callback, delay, repeat) => {
    const id = nextId;
    nextId += 1;
    jobs.set(id, { callback, delay, repeat, at: now + delay });
    return id;
  };
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  return {
    Date: FakeDate,
    setTimeout: (callback, delay = 0) => schedule(callback, delay, false),
    setInterval: (callback, delay) => schedule(callback, delay, true),
    clear: (id) => jobs.delete(id),
    flush,
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...jobs].filter(([, job]) => job.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, job] = due;
        now = Math.max(now, job.at);
        if (job.repeat) job.at = now + job.delay;
        else jobs.delete(id);
        job.callback();
        await flush();
      }
      now = target;
    },
    // Сон: время ушло вперёд, но ни один таймер за это время не сработал.
    jump(ms) { now += ms; }
  };
}

async function startApp({ now, data = {} }) {
  const clock = createClock(now);
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const elements = {};
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) {
    elements[id] = Object.assign(createElement(), { id });
  }
  for (const [, classes, id] of html.matchAll(/class="([^"]*\bhidden\b[^"]*)" id="([^"]+)"/g)) {
    classes.split(' ').forEach((name) => elements[id].classList.add(name));
  }

  const host = { sleptMs: 0, finished: [], timerStates: [], notices: [] };
  const state = {
    sessions: [],
    tasks: [],
    ...data,
    stats: { totalXP: 0, level: 1, currentStreak: 0, bestStreak: 0, lastActiveDate: '', ...data.stats },
    settings: { workDuration: 25, breakDuration: 5, apiKey: '', ...data.settings }
  };
  const documentListeners = {};
  const documentStub = {
    addEventListener: (type, handler) => { (documentListeners[type] ||= []).push(handler); },
    querySelectorAll: (selector) => (selector === '[id]' ? Object.values(elements) : []),
    getElementById: (id) => elements[id] || null,
    createElement
  };
  const audioNode = () => ({
    connect: (next) => next, start() {}, stop() {},
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: {},
    threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}
  });
  const windowListeners = {};
  let audio = null;
  const context = vm.createContext({
    console,
    document: documentStub,
    structuredClone,
    Intl,
    crypto: { randomUUID: () => 'id' },
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    setInterval: clock.setInterval,
    clearTimeout: clock.clear,
    clearInterval: clock.clear,
    AudioContext: class {
      constructor() { this.state = 'running'; this.currentTime = 0; audio = this; }
      async suspend() { this.state = 'suspended'; }
      async resume() { this.state = 'running'; }
      createDynamicsCompressor() { return audioNode(); }
      createOscillator() { return audioNode(); }
      createGain() { return audioNode(); }
    }
  });
  host.audioState = () => audio?.state;
  context.window = context;
  context.addEventListener = (type, handler) => { (windowListeners[type] ||= []).push(handler); };
  context.initializeWorkspace = () => {};
  context.api = {
    getOpenRouterConfig: async () => ({ hasEnvAPIKey: false }),
    loadData: async () => state,
    takeNotices: async () => host.notices.splice(0),
    saveData: async (snapshot) => { host.saved = snapshot; return snapshot; },
    setTimerState: async (timerState) => { host.timerStates.push(timerState && { ...timerState }); },
    getSleptMs: async () => host.sleptMs,
    notifyTimerFinished: async (mode) => { host.finished.push(mode); }
  };
  for (const script of SCRIPTS) {
    vm.runInContext(fs.readFileSync(path.join(SRC, script), 'utf8'), context, { filename: script });
  }
  await Promise.all(documentListeners.DOMContentLoaded.map((handler) => handler()));
  await clock.flush();

  return {
    clock,
    elements,
    host,
    data: state,
    click: async (id) => { await elements[id].emit('click'); await clock.flush(); },
    pressKey: async (key) => {
      for (const handler of documentListeners.keydown || []) handler({ key, preventDefault() {} });
      await clock.flush();
    },
    async sleep(ms) { clock.jump(ms); host.sleptMs += ms; await clock.advance(0); },
    isHidden: (id) => elements[id].classList.contains('hidden')
  };
}

module.exports = { startApp };
