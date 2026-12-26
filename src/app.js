const {
  applyTaskToggleXP,
  getLevel,
  getLevelProgress,
  getTodaySessions,
  updateStreak,
  formatDateKey
} = window.FocusForgeCore;

const {
  parseTaskInput,
  createTasksForDate,
  getNextOpenTaskOrder,
  toggleTask,
  reorderTasks,
  getOpenTodayTasks,
  getDoneTodayTasks,
  getWaitingTasks,
  formatRemainingTasksForClipboard,
  getOpenTasksBeforeDate,
  getOpenTaskGroupsBeforeDate,
  moveTaskToDate,
  moveTaskToWaiting,
  moveOpenTasksOnDateToDate,
  moveOpenTasksBeforeDate,
  updateTaskTitle,
  deleteTask
} = window.FocusForgeTasks;

const {
  getHistoryDays
} = window.FocusForgeHistory;

const TIMER_RADIUS = 96;
const TIMER_CIRCUMFERENCE = 2 * Math.PI * TIMER_RADIUS;
const WORK_DURATIONS = [15, 25, 45];
const BREAK_DURATIONS = [5, 10, 15];
const HISTORY_DAYS = 14;
const TODAY_POLL_INTERVAL_MS = 30_000;
const TICK_GAP_MS = 5_000;
const TOAST_MS = 3_000;
// После такой паузы помидор считается сегодняшним, а не вчерашним.
const LONG_PAUSE_MS = 2 * 60 * 60 * 1000;
const HOURGLASS_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h14M5 21h14M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4"/></svg>';

let data = null;
let timer = null;
let mode = 'work';
let isRunning = false;
let remainingSeconds = 25 * 60;
// Полная длина текущего отрезка: настройки могут измениться, пока он идёт.
let segmentSeconds = 25 * 60;
let isSegmentStarted = false;
let endTime = 0;
let lastTickAt = 0;
let pausedAt = 0;
let sleptBeforeStart = null;
let isCheckingSleep = false;
let selectedWorkDuration = 25;
let selectedBreakDuration = 5;
let activeTab = 'open';
let draggedTaskId = null;
let todayDate = '';
let dailyRenderedDate = '';
// Дата фиксируется на старте рабочего отрезка, чтобы поздний помидор
// (23:50–00:15) не переезжал в другой день. Обновляется после долгой паузы.
let sessionDate = '';
let selectedDate = '';
let isBulkInputOpen = false;
let isOverduePanelOpen = false;
let todayPoller = null;
let toastTimer = null;
let historyAICache = '';
let audioContext = null;
let audioCompressor = null;
let audioSleepTimer = null;
let openRouterConfig = {
  hasEnvAPIKey: false,
  defaultModel: 'openai/gpt-4o-mini'
};

const elements = {};

document.addEventListener('DOMContentLoaded', async () => {
  bindElements();
  bindEvents();
  openRouterConfig = await window.api.getOpenRouterConfig();
  try {
    data = await window.api.loadData();
  } catch (error) {
    showNotice(`Не удалось прочитать данные: ${error.message}`);
    throw error;
  }
  window.initializeWorkspace(data.settings.layout, async (layout) => {
    data.settings.layout = layout;
    await saveData();
  });
  selectedWorkDuration = data.settings.workDuration;
  selectedBreakDuration = data.settings.breakDuration;
  todayDate = getToday();
  selectedDate = todayDate;
  startTodayPoller();
  await updateStreakOnLaunch();
  resetTimer();
  renderQuote();
  render();
  await showStoreNotices();
});

function bindElements() {
  for (const element of document.querySelectorAll('[id]')) {
    elements[element.id] = element;
  }
  elements.timerProgress.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
}

function bindEvents() {
  elements.dailyForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!data || !elements.dailyInput.value.trim()) return;
    data.settings.daily = window.FocusForgeDaily.addDaily(data.settings.daily, elements.dailyInput.value, crypto.randomUUID());
    elements.dailyInput.value = '';
    renderDaily();
    saveData().catch(() => {});
  });
  window.addEventListener('focus', () => {
    if (data && dailyRenderedDate !== getToday()) renderDaily();
  });
  // Окно могло быть спрятано всю ночь: новый день нужен сразу, а не через 30 секунд.
  document.addEventListener('visibilitychange', () => {
    if (data && document.visibilityState === 'visible') handleDayChange();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !elements.pomodoroDoneModal.classList.contains('hidden')) {
      event.preventDefault();
      onPomodoroFinish();
    }
  });
  // Скрытое окно может пропускать свои тики, поэтому об окончании напоминает оболочка.
  window.api.onHostTick?.(tickTimer);
  elements.closeWindow.addEventListener('click', () => window.api.closeWindow());
  elements.minimizeWindow.addEventListener('click', () => window.api.minimizeWindow());
  elements.settingsButton.addEventListener('click', openSettings);
  elements.quoteEdit.addEventListener('click', openQuoteEditor);
  elements.quoteAdd.addEventListener('click', openQuoteEditor);
  elements.quoteCancel.addEventListener('click', closeQuoteEditor);
  elements.quoteForm.addEventListener('submit', saveQuote);
  elements.quoteModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeQuoteEditor(); }
  });
  elements.startPauseButton.addEventListener('click', toggleTimer);
  elements.resetButton.addEventListener('click', resetTimer);
  elements.openRouterLink.addEventListener('click', () => {
    window.api.openExternal('https://openrouter.ai/keys');
  });
  elements.cancelApiKeyButton.addEventListener('click', () => hideModal(elements.apiKeyModal));
  elements.saveApiKeyButton.addEventListener('click', saveApiKeyAndContinue);
  elements.cancelSettingsButton.addEventListener('click', () => hideModal(elements.settingsModal));
  elements.saveSettingsButton.addEventListener('click', saveSettings);
  elements.deleteKeyButton.addEventListener('click', deleteApiKey);
  elements.toggleKeyButton.addEventListener('click', toggleApiKeyVisibility);
  elements.tabOpen.addEventListener('click', () => { activeTab = 'open'; renderTasks(); });
  bindTaskDestination(elements.tabOpen, id => onMoveTaskToDate(id, selectedDate));
  elements.tabWaiting.addEventListener('click', () => { activeTab = 'waiting'; renderTasks(); });
  bindTaskDestination(elements.tabWaiting, onMoveTaskToWaiting);
  elements.tabBacklog.addEventListener('click', () => { activeTab = 'backlog'; renderTasks(); });
  bindTaskDestination(elements.tabBacklog, id => onMoveTaskToDate(id, null));
  elements.tabDone.addEventListener('click', () => { activeTab = 'done'; renderTasks(); });
  elements.copyRemainingTasksButton.addEventListener('click', copyRemainingTasks);
  elements.tasksBulkToggle.addEventListener('click', toggleBulkInput);
  elements.tasksBulkSubmit.addEventListener('click', onBulkSubmit);
  elements.tasksInlineInput.addEventListener('keydown', onInlineKeydown);
  elements.toggleOverdueTasksButton.addEventListener('click', toggleOverduePanel);
  elements.moveYesterdayTasksButton.addEventListener('click', onMoveYesterdayTasks);
  elements.moveAllOverdueTasksButton.addEventListener('click', onMoveAllOverdueTasks);
  elements.openHistoryButton.addEventListener('click', openHistory);
  elements.historyCloseButton.addEventListener('click', closeHistory);
  elements.pomodoroAgainButton.addEventListener('click', onPomodoroAgain);
  elements.pomodoroBreakButton.addEventListener('click', onPomodoroBreak);
  elements.pomodoroFinishButton.addEventListener('click', onPomodoroFinish);
  elements.notice.addEventListener('click', () => elements.notice.classList.add('hidden'));
}

function toggleTimer() {
  if (isRunning) {
    pauseTimer();
    return;
  }
  startTimer();
}

function startTimer() {
  if (isRunning || remainingSeconds === 0) {
    return;
  }
  if (mode === 'work' && (!isSegmentStarted || isLongPause())) {
    sessionDate = getToday();
  }
  isSegmentStarted = true;
  isRunning = true;
  hideToast();
  prepareAudio();
  lastTickAt = Date.now();
  endTime = lastTickAt + remainingSeconds * 1000;
  sleptBeforeStart = window.api.getSleptMs();
  timer = setInterval(tickTimer, 1000);
  window.api.setTimerState({ endTime, mode });
  renderTimer();
}

function isLongPause() {
  return !isRunning && Date.now() - pausedAt > LONG_PAUSE_MS;
}

function pauseTimer() {
  if (isRunning) {
    pausedAt = Date.now();
  }
  clearInterval(timer);
  timer = null;
  isRunning = false;
  endTime = 0;
  window.api.setTimerState(null);
  renderTimer();
}

// Готовит новый отрезок: он не начат, пока не нажат «Старт».
function prepareSegment(nextMode) {
  mode = nextMode;
  isSegmentStarted = false;
  segmentSeconds = getModeDurationSeconds();
  remainingSeconds = segmentSeconds;
  renderTimer();
}

// Во время перерыва та же кнопка пропускает его и возвращает к работе.
function resetTimer() {
  pauseTimer();
  prepareSegment('work');
}

function tickTimer() {
  if (!isRunning || isCheckingSleep) {
    return;
  }
  const now = Date.now();
  const gap = now - lastTickAt;
  lastTickAt = now;
  if (gap > TICK_GAP_MS) {
    resolveTickGap();
    return;
  }
  advanceTimer();
}

// Тиков долго не было: либо система тормозила скрытое окно, либо Mac спал.
// Сон не считается работой, поэтому таймер встаёт на паузу с прежним остатком.
// Для перерыва сон — тоже отдых: он просто заканчивается.
async function resolveTickGap() {
  isCheckingSleep = true;
  try {
    const [sleptBefore, sleptTotal] = await Promise.all([sleptBeforeStart, window.api.getSleptMs()]);
    if (!isRunning) {
      return;
    }
    const sleptMs = sleptTotal - sleptBefore;
    const awakeRemaining = Math.ceil((endTime + sleptMs - Date.now()) / 1000);
    if (mode === 'break' || sleptMs < TICK_GAP_MS || awakeRemaining <= 0) {
      advanceTimer();
      return;
    }
    remainingSeconds = Math.min(segmentSeconds, awakeRemaining);
    pauseTimer();
    pausedAt -= sleptMs;
    showToast('Mac спал — таймер на паузе', 0);
  } finally {
    isCheckingSleep = false;
  }
}

function advanceTimer() {
  remainingSeconds = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
  renderTimer();

  if (remainingSeconds === 0) {
    finishCurrentMode();
  }
}

function finishCurrentMode() {
  pauseTimer();
  playBeep();
  window.api.notifyTimerFinished(mode);

  if (mode === 'work') {
    isSegmentStarted = false;
    recordPomodoroSession();
    showModal(elements.pomodoroDoneModal);
    return;
  }

  prepareSegment('work');
}

function recordPomodoroSession() {
  const session = {
    date: sessionDate,
    time: getCurrentTime(),
    xp: 0
  };
  data.sessions.unshift(session);
  refreshStreak();
  renderStats();
  saveData().catch(() => {}); // Об ошибке уже сообщает очередь сохранений.
}

async function onPomodoroAgain() {
  hideModal(elements.pomodoroDoneModal);
  prepareSegment('work');
  startTimer();
}

function onPomodoroFinish() {
  hideModal(elements.pomodoroDoneModal);
  prepareSegment('work');
}

async function onPomodoroBreak() {
  hideModal(elements.pomodoroDoneModal);
  prepareSegment('break');
  startTimer();
  render();
}

// Возвращает true, если стрик изменился и данные нужно сохранить.
function refreshStreak() {
  if (isFinishingPastDay()) {
    return false;
  }
  const nextStats = updateStreak(data.stats, data.sessions, getToday());
  if (JSON.stringify(nextStats) === JSON.stringify(data.stats)) {
    return false;
  }
  data.stats = nextStats;
  return true;
}

// Помидор ещё может попасть во вчерашний день, поэтому итог того дня подводить рано.
function isFinishingPastDay() {
  return mode === 'work' && isSegmentStarted && sessionDate !== getToday() && !isLongPause();
}

async function updateStreakOnLaunch() {
  if (refreshStreak()) {
    await saveData();
  }
}

async function saveApiKeyAndContinue() {
  const apiKey = elements.apiKeyInput.value.trim();
  if (!apiKey) {
    return;
  }
  data.settings.apiKey = apiKey;
  await saveData();
  hideModal(elements.apiKeyModal);
  if (!elements.historyOverlay.classList.contains('hidden')) {
    onHistoryAIClick();
  }
}

function openSettings() {
  selectedWorkDuration = data.settings.workDuration;
  selectedBreakDuration = data.settings.breakDuration;
  elements.settingsApiKey.value = data.settings.apiKey || '';
  renderDurationOptions();
  showModal(elements.settingsModal);
}

async function saveSettings() {
  data.settings.workDuration = selectedWorkDuration;
  data.settings.breakDuration = selectedBreakDuration;
  data.settings.apiKey = elements.settingsApiKey.value.trim();
  await saveData();
  hideModal(elements.settingsModal);

  // Начатый отрезок доигрывает со своей длиной, новая длительность — со следующего.
  if (!isSegmentStarted) {
    prepareSegment(mode);
  }
  render();
  showToast('Настройки сохранены');
}

async function deleteApiKey() {
  data.settings.apiKey = '';
  elements.settingsApiKey.value = '';
  await saveData();
  showToast('Ключ удалён');
}

function toggleApiKeyVisibility() {
  const isHidden = elements.settingsApiKey.type === 'password';
  elements.settingsApiKey.type = isHidden ? 'text' : 'password';
  elements.toggleKeyButton.textContent = isHidden ? 'Скрыть' : 'Показать';
}

function render() {
  renderDaily();
  renderTimer();
  renderTasks();
  renderStats();
}

function renderTimer() {
  elements.timerTime.textContent = formatTimer(remainingSeconds);
  elements.startPauseButton.textContent = isRunning ? 'Пауза' : 'Старт';
  elements.resetButton.textContent = mode === 'work' ? 'Сброс' : 'Пропустить';
  elements.modeText.textContent = mode === 'work' ? 'Работа' : 'Отдых';
  const modeColor = mode === 'work' ? 'var(--accent)' : 'var(--rest)';
  elements.modeDot.style.background = modeColor;
  elements.timerProgress.style.stroke = modeColor;

  const progress = remainingSeconds / segmentSeconds;
  elements.timerProgress.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - progress));
}

function renderTasks() {
  renderWeekStrip();
  renderRollover();

  const open = getOpenTodayTasks(data.tasks, selectedDate);
  const done = getDoneTodayTasks(data.tasks, selectedDate);

  elements.tabOpenCount.textContent = `${done.length}/${open.length + done.length}`;
  elements.tabDoneCount.textContent = String(done.length);
  const backlog = getOpenTodayTasks(data.tasks, null);
  const waiting = getWaitingTasks(data.tasks);
  const visibleOpen = activeTab === 'waiting' ? waiting : activeTab === 'backlog' ? backlog : open;
  elements.tabWaitingCount.textContent = String(waiting.length);
  elements.tabWaiting.classList.toggle('is-active', activeTab === 'waiting');
  elements.tabBacklogCount.textContent = String(backlog.length);
  elements.tabBacklog.classList.toggle('is-active', activeTab === 'backlog');
  elements.backlogHint.classList.toggle('hidden', activeTab !== 'backlog');
  elements.tasksEmpty.querySelector('h1').textContent = activeTab === 'waiting' ? 'В ожидании нет задач' : 'Задач нет';
  elements.tasksEmpty.querySelector('.subtitle').classList.toggle('hidden', activeTab === 'waiting');
  elements.tasksEmpty.querySelector('.subtitle').textContent = activeTab === 'backlog'
    ? 'Добавь идеи без даты — они будут доступны в любой день.'
    : 'Добавь одну задачу или пачку строк на выбранный день.';
  elements.tasksBulkInput.setAttribute('aria-label', activeTab === 'waiting' ? 'Список задач в ожидании' : activeTab === 'backlog' ? 'Список задач в Backlog' : 'Список задач на выбранный день');

  elements.tabOpen.classList.toggle('is-active', activeTab === 'open');
  elements.tabDone.classList.toggle('is-active', activeTab === 'done');
  elements.tasksOpenView.classList.toggle('hidden', activeTab === 'done');
  elements.tasksDoneView.classList.toggle('hidden', activeTab !== 'done');
  elements.copyRemainingTasksButton.disabled = visibleOpen.length === 0;
  const copyLabel = activeTab === 'waiting' ? 'Скопировать ожидание' : activeTab === 'backlog' ? 'Скопировать Backlog' : 'Скопировать оставшиеся задачи';
  elements.copyRemainingTasksButton.title = copyLabel;
  elements.copyRemainingTasksButton.setAttribute('aria-label', copyLabel);

  if (activeTab !== 'done') {
    renderOpenList(visibleOpen);
  } else {
    renderDoneList(done);
  }
}

function renderWeekStrip() {
  elements.tasksWeekStrip.innerHTML = '';
  for (const day of getPlanningWeek(todayDate, selectedDate)) {
    const openCount = getOpenTodayTasks(data.tasks, day.date).length;
    const button = document.createElement('button');
    button.className = [
      'tasks-day-button',
      day.date === selectedDate ? 'is-selected' : '',
      day.date === todayDate ? 'is-today' : ''
    ].filter(Boolean).join(' ');
    button.type = 'button';
    button.setAttribute('aria-label', day.title);
    button.innerHTML = `
      <span class="tasks-day-name">${day.name}</span>
      <span class="tasks-day-date">${day.day}</span>
      <span class="tasks-day-count">${openCount}</span>
    `;
    button.addEventListener('click', () => {
      selectedDate = day.date;
      activeTab = 'open';
      renderTasks();
    });
    bindTaskDestination(button, id => onMoveTaskToDate(id, day.date));
    elements.tasksWeekStrip.appendChild(button);
  }
}

function renderRollover() {
  const overdue = getOpenTasksBeforeDate(data.tasks, todayDate);
  const hasOverdue = overdue.length > 0;
  elements.tasksRollover.classList.toggle('hidden', !hasOverdue);
  elements.tasksOverduePanel.classList.toggle('hidden', !hasOverdue || !isOverduePanelOpen);
  if (!hasOverdue) {
    isOverduePanelOpen = false;
    elements.tasksOverduePanel.innerHTML = '';
    return;
  }
  const verb = overdue.length === 1 ? 'ждет' : 'ждут';
  elements.tasksRolloverText.textContent = `${overdue.length} ${pluralizeTasks(overdue.length)} ${verb} переноса`;
  elements.toggleOverdueTasksButton.textContent = isOverduePanelOpen ? 'Скрыть' : 'Посмотреть';
  const yesterday = addDaysToDateKey(todayDate, -1);
  const yesterdayCount = getOpenTodayTasks(data.tasks, yesterday).length;
  elements.moveYesterdayTasksButton.disabled = yesterdayCount === 0;
  renderOverduePanel();
}

function renderOverduePanel() {
  elements.tasksOverduePanel.innerHTML = '';
  if (!isOverduePanelOpen) {
    return;
  }
  for (const group of getOpenTaskGroupsBeforeDate(data.tasks, todayDate)) {
    const groupEl = document.createElement('div');
    groupEl.className = 'tasks-overdue-group';
    const title = document.createElement('div');
    title.className = 'tasks-overdue-date';
    title.textContent = `${formatShortDate(group.date)} · ${group.tasks.length}`;
    groupEl.appendChild(title);
    for (const task of group.tasks) {
      const row = document.createElement('div');
      row.className = 'tasks-overdue-item';
      row.textContent = task.title;
      groupEl.appendChild(row);
    }
    elements.tasksOverduePanel.appendChild(groupEl);
  }
}

function renderOpenList(open) {
  const hasAny = open.length > 0;
  elements.tasksEmpty.classList.toggle('hidden', hasAny);
  elements.tasksList.classList.toggle('hidden', !hasAny);
  elements.tasksBulkForm.classList.toggle('hidden', !isBulkInputOpen);
  elements.tasksBulkToggle.textContent = isBulkInputOpen ? 'Скрыть пачку' : '+ пачка';
  elements.tasksList.innerHTML = '';
  for (const task of open) {
    elements.tasksList.appendChild(buildTaskRow(task, true));
  }
}

async function copyRemainingTasks() {
  const open = activeTab === 'waiting' ? getWaitingTasks(data.tasks) : getOpenTodayTasks(data.tasks, activeTab === 'backlog' ? null : selectedDate);
  if (!open.length) {
    showToast('Нет оставшихся задач');
    return;
  }
  try {
    await window.api.copyToClipboard(formatRemainingTasksForClipboard(open));
    showToast(activeTab === 'waiting' ? 'Ожидание скопировано' : activeTab === 'backlog' ? 'Backlog скопирован' : 'Оставшиеся задачи скопированы');
  } catch (_error) {
    showToast('Не удалось скопировать');
  }
}

function renderDoneList(done) {
  elements.tasksDoneList.innerHTML = '';
  if (!done.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Пока ничего не закрыто';
    elements.tasksDoneList.appendChild(empty);
    return;
  }
  for (const task of done) {
    elements.tasksDoneList.appendChild(buildTaskRow(task, false));
  }
}

function buildTaskRow(task, draggable) {
  const row = document.createElement('div');
  row.className = `task-row ${task.done ? 'is-done' : ''}`;
  row.dataset.taskId = task.id;
  if (draggable) {
    row.draggable = true;
  }
  row.innerHTML = `
    ${task.waiting ? `<span class="waiting-marker" title="В ожидании">${HOURGLASS_ICON}</span>` : task.date === null ? '<span class="backlog-marker" title="Без даты">◇</span>' : `<button class="checkbox" type="button" aria-label="${task.done ? 'Вернуть в задачи' : 'Выполнить задачу'}">${task.done ? '✓' : ''}</button>`}
    <div class="title" tabindex="0" title="Двойной клик или Enter для редактирования">${escapeHTML(task.title)}</div>
    ${draggable && !task.waiting ? `<button class="task-action task-action-waiting" type="button" aria-label="В ожидание" title="В ожидание">${HOURGLASS_ICON}</button>` : ''}
    ${draggable ? `<button class="task-action task-action-move ${task.date === null ? 'backlog-today' : ''}" type="button" aria-label="${task.date === null ? 'На сегодня' : 'Перенести на следующий день'}" title="${task.date === null ? 'На сегодня' : 'Перенести на следующий день'}">${task.date === null ? 'На сегодня' : '→'}</button>` : ''}
    ${draggable && task.date !== null ? '<button class="task-action task-action-backlog" type="button" aria-label="В Backlog" title="В Backlog">◇</button>' : ''}
    <button class="task-action task-action-delete" type="button" aria-label="Удалить" title="Удалить">✕</button>
    ${draggable ? '<span class="grip">⋮⋮</span>' : ''}
  `;
  row.querySelector('.checkbox')?.addEventListener('click', () => onTaskCheckboxClick(task.id, row));
  row.querySelector('.task-action-waiting')?.addEventListener('click', (event) => {
    event.stopPropagation();
    onMoveTaskToWaiting(task.id);
  });
  row.querySelector('.task-action-delete').addEventListener('click', (event) => {
    event.stopPropagation();
    onTaskDelete(task.id);
  });
  row.querySelector('.task-action-move')?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (task.date === null) onMoveTaskToDate(task.id, getToday());
    else onMoveTaskTomorrow(task.id);
  });
  row.querySelector('.task-action-backlog')?.addEventListener('click', () => onMoveTaskToDate(task.id, null));
  row.querySelector('.title').addEventListener('dblclick', () => startInlineEdit(task.id, row));
  row.querySelector('.title').addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      startInlineEdit(task.id, row);
    }
  });
  if (draggable) {
    row.addEventListener('dragstart', (event) => onTaskDragStart(event, task.id, row));
    row.addEventListener('dragover', (event) => onTaskDragOver(event, row));
    row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
    row.addEventListener('drop', (event) => onTaskDrop(event, task.id, row));
    row.addEventListener('dragend', () => onTaskDragEnd(row));
  }
  return row;
}

function startInlineEdit(taskId, row) {
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task || row.classList.contains('is-editing')) {
    return;
  }
  const titleEl = row.querySelector('.title');
  if (!titleEl) {
    return;
  }
  row.classList.add('is-editing');
  const wasDraggable = row.draggable;
  row.draggable = false;

  const input = document.createElement('input');
  input.className = 'title-input';
  input.maxLength = 200;
  input.value = task.title;

  let cancelled = false;
  let finished = false;

  const finish = async () => {
    if (finished) {
      return;
    }
    finished = true;
    row.classList.remove('is-editing');
    row.draggable = wasDraggable;
    if (cancelled) {
      render();
      return;
    }
    const next = input.value.trim();
    if (!next) {
      await onTaskDelete(taskId);
      return;
    }
    if (next === task.title) {
      render();
      return;
    }
    data.tasks = updateTaskTitle(data.tasks, taskId, next);
    await saveData();
    render();
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelled = true;
      input.blur();
    }
  });
  input.addEventListener('blur', finish);

  titleEl.replaceWith(input);
  input.focus();
  input.select();
}

async function onTaskDelete(taskId) {
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task) {
    return;
  }
  const wasDone = task.done;
  if (wasDone) {
    data.stats.totalXP = applyTaskToggleXP(data.stats.totalXP, false);
  }
  data.tasks = deleteTask(data.tasks, taskId);
  await saveData();
  render();
  showToast(wasDone ? 'Удалено · −25 XP' : 'Удалено');
}

async function onMoveTaskTomorrow(taskId) {
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task || task.done || task.date === null || task.waiting) {
    return;
  }
  const nextDate = addDaysToDateKey(task.date, 1);
  data.tasks = moveTaskToDate(data.tasks, taskId, nextDate);
  await saveData();
  render();
  showToast(`Перенесено на ${formatShortDate(nextDate)}`);
}

async function onMoveYesterdayTasks() {
  const yesterday = addDaysToDateKey(todayDate, -1);
  const yesterdayTasks = getOpenTodayTasks(data.tasks, yesterday);
  if (!yesterdayTasks.length) {
    renderTasks();
    return;
  }
  data.tasks = moveOpenTasksOnDateToDate(data.tasks, yesterday, todayDate);
  selectedDate = todayDate;
  activeTab = 'open';
  await saveData();
  render();
  showToast(`Перенесено со вчера: ${yesterdayTasks.length}`);
}

async function onMoveAllOverdueTasks() {
  const overdue = getOpenTasksBeforeDate(data.tasks, todayDate);
  if (!overdue.length) {
    renderTasks();
    return;
  }
  data.tasks = moveOpenTasksBeforeDate(data.tasks, todayDate, todayDate);
  selectedDate = todayDate;
  activeTab = 'open';
  await saveData();
  render();
  showToast(`Перенесено: ${overdue.length}`);
}

function toggleOverduePanel() {
  isOverduePanelOpen = !isOverduePanelOpen;
  renderTasks();
}

function toggleBulkInput() {
  isBulkInputOpen = !isBulkInputOpen;
  renderTasks();
  if (isBulkInputOpen) {
    elements.tasksBulkInput.focus();
  }
}

async function onBulkSubmit() {
  const raw = elements.tasksBulkInput.value;
  const parsed = parseTaskInput(raw);
  if (!parsed.length) {
    return;
  }
  const waiting = activeTab === 'waiting';
  const targetDate = activeTab === 'backlog' || waiting ? null : selectedDate;
  const nextOrder = getNextOpenTaskOrder(data.tasks, targetDate, waiting);
  const newTasks = createTasksForDate(parsed, targetDate, nextOrder, waiting);
  for (const task of newTasks) {
    data.tasks.push(task);
    if (task.done) {
      data.stats.totalXP = applyTaskToggleXP(data.stats.totalXP, true);
    }
  }
  elements.tasksBulkInput.value = '';
  await saveData();
  render();
}

async function onInlineKeydown(event) {
  if (event.key !== 'Enter') {
    return;
  }
  event.preventDefault();
  const raw = elements.tasksInlineInput.value;
  const parsed = parseTaskInput(raw);
  if (!parsed.length) {
    return;
  }
  const waiting = activeTab === 'waiting';
  const targetDate = activeTab === 'backlog' || waiting ? null : selectedDate;
  const nextOrder = getNextOpenTaskOrder(data.tasks, targetDate, waiting);
  const newTasks = createTasksForDate(parsed, targetDate, nextOrder, waiting);
  for (const task of newTasks) {
    data.tasks.push(task);
    if (task.done) {
      data.stats.totalXP = applyTaskToggleXP(data.stats.totalXP, true);
    }
  }
  elements.tasksInlineInput.value = '';
  await saveData();
  render();
}

async function onTaskCheckboxClick(taskId, rowElement) {
  const task = data.tasks.find((t) => t.id === taskId);
  if (!task || task.date === null || task.waiting) {
    return;
  }
  const oldLevel = getLevel(data.stats.totalXP);
  const nextDone = !task.done;
  data.stats.totalXP = applyTaskToggleXP(data.stats.totalXP, nextDone);
  data.tasks = toggleTask(data.tasks, taskId);

  rowElement.classList.add('is-leaving');
  await saveData();

  setTimeout(() => {
    render();
    showToast(nextDone ? '+25 XP' : '−25 XP');
    const newLevel = getLevel(data.stats.totalXP);
    if (newLevel.level > oldLevel.level) {
      showLevelUp(newLevel.name);
    }
  }, 200);
}

function onTaskDragStart(event, taskId, row) {
  draggedTaskId = taskId;
  row.classList.add('is-dragging');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', taskId);
}

function onTaskDragOver(event, row) {
  if (!draggedTaskId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  if (row.dataset.taskId !== draggedTaskId) {
    row.classList.add('is-drop-target');
  }
}

async function onTaskDrop(event, targetId, row) {
  event.preventDefault();
  row.classList.remove('is-drop-target');
  if (!draggedTaskId || draggedTaskId === targetId) {
    return;
  }
  data.tasks = reorderTasks(data.tasks, draggedTaskId, targetId);
  await saveData();
  render();
}

function onTaskDragEnd(row) {
  row.classList.remove('is-dragging');
  row.classList.remove('is-drop-target');
  draggedTaskId = null;
  document.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
}

function renderStats() {
  const todaySessions = getTodaySessions(data.sessions, getToday());
  const level = getLevel(data.stats.totalXP);
  const progress = getLevelProgress(data.stats.totalXP);
  elements.levelNumber.textContent = `Lvl ${level.level}`;
  elements.levelName.textContent = level.name;
  elements.streakText.textContent = `🔥 ${data.stats.currentStreak} дней`;
  elements.todaySessionsText.textContent = `Сессий: ${todaySessions.length}`;
  elements.totalXPText.textContent = `Всего XP: ${data.stats.totalXP}`;

  if (progress.required === 0) {
    elements.xpBarFill.style.width = '100%';
    elements.xpProgressText.textContent = 'Максимальный уровень';
  } else {
    elements.xpBarFill.style.width = `${Math.min(100, (progress.current / progress.required) * 100)}%`;
    elements.xpProgressText.textContent = `${progress.current} / ${progress.required} XP до Lvl ${progress.nextLevel}`;
  }
}

function renderDurationOptions() {
  renderSegmentedOptions(elements.workDurationOptions, WORK_DURATIONS, selectedWorkDuration, (value) => {
    selectedWorkDuration = value;
    renderDurationOptions();
  });
  renderSegmentedOptions(elements.breakDurationOptions, BREAK_DURATIONS, selectedBreakDuration, (value) => {
    selectedBreakDuration = value;
    renderDurationOptions();
  });
}

function renderSegmentedOptions(container, values, selectedValue, onSelect) {
  container.innerHTML = '';
  for (const value of values) {
    const button = document.createElement('button');
    button.className = `secondary-button ${value === selectedValue ? 'is-active' : ''}`;
    button.textContent = `${value} мин`;
    button.addEventListener('click', () => onSelect(value));
    container.appendChild(button);
  }
}

function openHistory() {
  historyAICache = '';
  renderHistory();
  elements.historyOverlay.classList.remove('hidden');
}

function closeHistory() {
  elements.historyOverlay.classList.add('hidden');
}

function renderHistory() {
  const days = getHistoryDays(data.tasks, data.sessions, todayDate, HISTORY_DAYS);
  const today = days[days.length - 1];
  elements.historyBody.innerHTML = '';

  elements.historyBody.appendChild(buildHistoryToday(today));
  elements.historyBody.appendChild(buildHistoryChart(days));
  elements.historyBody.appendChild(buildHistoryFeed(days.slice(0, -1).reverse()));
}

function buildHistoryToday(stats) {
  const container = document.createElement('div');
  container.className = 'history-today';
  container.innerHTML = `
    <h3>Сегодня · ${escapeHTML(getDisplayDate())}</h3>
    <div class="history-meta">${stats.closed}/${stats.total} задач · ${stats.pomodoros} 🍅 · ${stats.xp} XP</div>
    <div class="history-closed-list" id="historyTodayClosedList"></div>
    <button class="secondary-button history-ai-button" id="historyAIButton">AI-комментарий ✨</button>
    <div class="history-ai-text hidden" id="historyAIText"></div>
  `;
  const closedList = container.querySelector('#historyTodayClosedList');
  const closed = getDoneTodayTasks(data.tasks, todayDate);
  if (!closed.length) {
    closedList.textContent = 'Пока ничего не закрыто';
  } else {
    for (const task of closed) {
      const row = document.createElement('div');
      row.textContent = `✓ ${task.title}`;
      closedList.appendChild(row);
    }
  }
  container.querySelector('#historyAIButton').addEventListener('click', onHistoryAIClick);
  return container;
}

function buildHistoryChart(days) {
  const container = document.createElement('div');
  container.className = 'history-chart';
  for (const day of days) {
    const bar = document.createElement('div');
    const percent = day.total === 0 ? 0 : (day.closed / day.total) * 100;
    bar.className = `history-chart-bar ${day.total === 0 ? 'is-empty' : ''}`;
    bar.style.height = `${Math.max(2, percent)}%`;
    bar.title = `${day.date}: ${day.closed}/${day.total} задач · ${day.pomodoros} 🍅`;
    container.appendChild(bar);
  }
  return container;
}

function buildHistoryFeed(days) {
  const container = document.createElement('div');
  container.className = 'history-feed';
  if (!days.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Нет истории за прошлые дни';
    container.appendChild(empty);
    return container;
  }
  for (const day of days) {
    container.appendChild(buildHistoryRow(day));
  }
  return container;
}

function buildHistoryRow(day) {
  const row = document.createElement('div');
  row.className = 'history-row';
  row.innerHTML = `
    <div class="history-row-head">
      <span>${formatHistoryDate(day.date)}</span>
      <span>${day.closed}/${day.total} задач · ${day.pomodoros} 🍅 · ${day.xp} XP</span>
    </div>
  `;
  row.addEventListener('click', () => expandHistoryRow(row, day));
  return row;
}

function expandHistoryRow(row, day) {
  if (row.classList.contains('is-expanded')) {
    return;
  }
  row.classList.add('is-expanded');
  const closed = getDoneTodayTasks(data.tasks, day.date);
  const list = document.createElement('div');
  list.className = 'history-closed-list';
  if (!closed.length) {
    list.textContent = 'Ничего не закрыто';
  } else {
    for (const task of closed) {
      const item = document.createElement('div');
      item.textContent = `✓ ${task.title}`;
      list.appendChild(item);
    }
  }
  row.appendChild(list);
}

function formatHistoryDate(dateKey) {
  const [y, m, d] = dateKey.split('-');
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(new Date(Number(y), Number(m) - 1, Number(d)));
}

async function onHistoryAIClick() {
  const button = document.getElementById('historyAIButton');
  const text = document.getElementById('historyAIText');
  if (!button || !text) {
    return;
  }
  if (!data.settings.apiKey && !openRouterConfig.hasEnvAPIKey) {
    showModal(elements.apiKeyModal);
    return;
  }
  if (historyAICache) {
    text.textContent = historyAICache;
    text.classList.remove('hidden');
    return;
  }
  const closed = getDoneTodayTasks(data.tasks, todayDate);
  const pomodoros = data.sessions.filter((s) => s.date === todayDate).length;
  button.disabled = true;
  button.textContent = 'Думаю…';
  try {
    const reply = await window.api.sendAIRequest(closed, pomodoros, data.settings.apiKey);
    historyAICache = reply;
    text.textContent = reply;
    text.classList.remove('hidden');
  } catch (error) {
    text.textContent = error.message || 'Что-то пошло не так. Попробуй ещё раз';
    text.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = 'AI-комментарий ✨';
  }
}

function startTodayPoller() {
  if (todayPoller) {
    clearInterval(todayPoller);
  }
  todayPoller = setInterval(handleDayChange, TODAY_POLL_INTERVAL_MS);
}

async function handleDayChange() {
  const currentDate = getToday();
  if (currentDate === todayDate) {
    // Стрик мог дожидаться конца помидора, начатого вчера.
    if (refreshStreak()) {
      renderStats();
      await saveData();
    }
    return;
  }
  const wasSelectedToday = selectedDate === todayDate;
  todayDate = currentDate;
  if (wasSelectedToday) {
    selectedDate = currentDate;
    activeTab = 'open';
  }
  await updateStreakOnLaunch();
  render();
}

function showLevelUp(levelName) {
  elements.levelUpText.textContent = `Level Up! ${levelName} 🎉`;
  elements.levelUpOverlay.classList.remove('hidden');
  const confettiInstance = window.confetti?.create(elements.confettiCanvas, { resize: true });
  confettiInstance?.({
    particleCount: 140,
    spread: 75,
    origin: { y: 0.55 }
  });
  setTimeout(() => elements.levelUpOverlay.classList.add('hidden'), 2000);
}

function showModal(modalElement) {
  modalElement.classList.remove('hidden');
}

function hideModal(modalElement) {
  modalElement.classList.add('hidden');
}

// durationMs = 0 — сообщение остаётся на экране.
function showToast(message, durationMs = TOAST_MS) {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.remove('hidden');
  if (durationMs > 0) {
    toastTimer = setTimeout(() => elements.toast.classList.add('hidden'), durationMs);
  }
}

function hideToast() {
  clearTimeout(toastTimer);
  elements.toast.classList.add('hidden');
}

// Важное сообщение: в отличие от toast остаётся, пока по нему не нажмут.
function showNotice(message) {
  elements.notice.textContent = message;
  elements.notice.classList.remove('hidden');
}

async function showStoreNotices() {
  const notices = await window.api.takeNotices();
  if (notices.length) {
    showNotice(notices.map(describeStoreNotice).join(' '));
  }
}

function describeStoreNotice({ type, file, backup, message }) {
  const saved = file ? ` Прежний файл сохранён как ${file}.` : '';
  switch (type) {
    case 'restored':
      return `Файл данных не читался, восстановлена копия ${backup}.${saved}`;
    case 'reset':
      return `Файл данных не читался, резервной копии нет — начинаем с чистого листа.${saved}`;
    case 'conflict':
      return `Данные изменила другая копия FocusForge — закрой её. Та версия сохранена как ${file}.`;
    default:
      return `Не удалось сделать резервную копию: ${message}`;
  }
}

let saveQueue = Promise.resolve();
function saveData() {
  const snapshot = structuredClone(data);
  const pending = saveQueue.then(() => window.api.saveData(snapshot));
  saveQueue = pending.then(showStoreNotices).catch(() => { showToast('Не удалось сохранить изменения'); });
  return pending;
}

function getModeDurationSeconds() {
  const minutes = mode === 'work' ? data.settings.workDuration : data.settings.breakDuration;
  return minutes * 60;
}

function formatTimer(seconds) {
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(restSeconds).padStart(2, '0')}`;
}

function getToday() {
  return formatDateKey(new Date());
}

function getPlanningWeek(anchorDate, visibleDate) {
  let startDate = anchorDate;
  const lastVisibleDate = addDaysToDateKey(anchorDate, 6);
  if (visibleDate < anchorDate) {
    startDate = visibleDate;
  } else if (visibleDate > lastVisibleDate) {
    startDate = addDaysToDateKey(visibleDate, -6);
  }
  return Array.from({ length: 7 }, (_, offset) => {
    const date = addDaysToDateKey(startDate, offset);
    const dateObject = parseDateKey(date);
    const name = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' })
      .format(dateObject)
      .replace('.', '');
    const title = new Intl.DateTimeFormat('ru-RU', {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    }).format(dateObject);
    return {
      date,
      name,
      day: String(dateObject.getDate()),
      title
    };
  });
}

function addDaysToDateKey(dateKey, days) {
  const date = parseDateKey(dateKey);
  date.setDate(date.getDate() + days);
  return formatDateKey(date);
}

function parseDateKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function formatShortDate(dateKey) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short'
  }).format(parseDateKey(dateKey));
}

function pluralizeTasks(count) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) {
    return 'задач';
  }
  if (last === 1) {
    return 'задача';
  }
  if (last >= 2 && last <= 4) {
    return 'задачи';
  }
  return 'задач';
}

function getCurrentTime() {
  return new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date());
}

function getDisplayDate() {
  const [y, m, d] = todayDate.split('-');
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date(Number(y), Number(m) - 1, Number(d)));
}

const WORK_END_NOTES = [523.25, 659.25, 783.99];
const BREAK_END_NOTES = [783.99, 659.25, 523.25];
const NOTE_STRIDE_SECONDS = 0.22;
const NOTE_DECAY_SECONDS = 0.85;
const NOTE_PEAK_GAIN = 0.95;
const CHIME_REPEAT_COUNT = 3;
const CHIME_REPEAT_GAP_SECONDS = 0.3;
const CHIME_TAIL_SECONDS = 1.5;

// Открытый звук не даёт Mac засыпать, поэтому он включён только на время сигнала.
function prepareAudio() {
  if (audioContext) {
    return;
  }
  audioContext = new AudioContext();
  audioCompressor = audioContext.createDynamicsCompressor();
  audioCompressor.threshold.value = -10;
  audioCompressor.knee.value = 8;
  audioCompressor.ratio.value = 4;
  audioCompressor.attack.value = 0.003;
  audioCompressor.release.value = 0.1;
  audioCompressor.connect(audioContext.destination);
  audioContext.suspend();
}

function playBeep() {
  prepareAudio();
  audioContext.resume();
  const notes = mode === 'work' ? WORK_END_NOTES : BREAK_END_NOTES;
  const cycleDuration = notes.length * NOTE_STRIDE_SECONDS + CHIME_REPEAT_GAP_SECONDS;
  clearTimeout(audioSleepTimer);
  audioSleepTimer = setTimeout(
    () => audioContext.suspend(),
    (CHIME_REPEAT_COUNT * cycleDuration + CHIME_TAIL_SECONDS) * 1000
  );
  for (let cycle = 0; cycle < CHIME_REPEAT_COUNT; cycle += 1) {
    const cycleStart = audioContext.currentTime + cycle * cycleDuration;
    for (let index = 0; index < notes.length; index += 1) {
      playBellNote(notes[index], cycleStart + index * NOTE_STRIDE_SECONDS);
    }
  }
}

function playBellNote(frequency, startAt) {
  const fundamental = audioContext.createOscillator();
  const overtone = audioContext.createOscillator();
  const fundamentalGain = audioContext.createGain();
  const overtoneGain = audioContext.createGain();
  const envelope = audioContext.createGain();

  fundamental.type = 'sine';
  overtone.type = 'sine';
  fundamental.frequency.value = frequency;
  overtone.frequency.value = frequency * 2;
  fundamentalGain.gain.value = 0.75;
  overtoneGain.gain.value = 0.25;

  fundamental.connect(fundamentalGain).connect(envelope);
  overtone.connect(overtoneGain).connect(envelope);
  envelope.connect(audioCompressor);

  envelope.gain.setValueAtTime(0.0001, startAt);
  envelope.gain.exponentialRampToValueAtTime(NOTE_PEAK_GAIN, startAt + 0.015);
  envelope.gain.exponentialRampToValueAtTime(0.0001, startAt + NOTE_DECAY_SECONDS);

  fundamental.start(startAt);
  overtone.start(startAt);
  fundamental.stop(startAt + NOTE_DECAY_SECONDS + 0.05);
  overtone.stop(startAt + NOTE_DECAY_SECONDS + 0.05);
}

function escapeHTML(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function onMoveTaskToDate(taskId, date) {
  data.tasks = moveTaskToDate(data.tasks, taskId, date);
  await saveData();
  render();
  showToast(date === null ? 'Перемещено в Backlog' : `Перенесено на ${formatShortDate(date)}`);
}

async function onMoveTaskToWaiting(taskId) {
  const nextTasks = moveTaskToWaiting(data.tasks, taskId);
  if (nextTasks === data.tasks) return;
  data.tasks = nextTasks;
  await saveData();
  render();
  showToast('Перемещено в ожидание');
}

function bindTaskDestination(element, moveTask) {
  element.addEventListener('dragover', (event) => {
    if (!draggedTaskId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    element.classList.add('is-drop-target');
  });
  element.addEventListener('dragleave', event => {
    if (!element.contains(event.relatedTarget)) element.classList.remove('is-drop-target');
  });
  element.addEventListener('drop', (event) => {
    if (!draggedTaskId) return;
    event.preventDefault();
    const id = draggedTaskId;
    draggedTaskId = null;
    element.classList.remove('is-drop-target');
    moveTask(id);
  });
}

function renderQuote() {
  const quote = data.settings.quote || {};
  const text = typeof quote.text === 'string' ? quote.text : '';
  const author = typeof quote.author === 'string' ? quote.author : '';
  elements.quoteText.textContent = text;
  elements.quoteText.classList.toggle('hidden', !text);
  elements.quoteAuthor.textContent = author ? `— ${author}` : '';
  elements.quoteAuthor.classList.toggle('hidden', !text || !author);
  elements.quoteAdd.classList.toggle('hidden', Boolean(text));
}

function openQuoteEditor() {
  const quote = data.settings.quote || {};
  elements.quoteInput.value = typeof quote.text === 'string' ? quote.text : '';
  elements.quoteAuthorInput.value = typeof quote.author === 'string' ? quote.author : '';
  showModal(elements.quoteModal);
  elements.quoteInput.focus();
}

function closeQuoteEditor() {
  hideModal(elements.quoteModal);
  elements.quoteEdit.focus();
}

async function saveQuote(event) {
  event.preventDefault();
  data.settings.quote = {
    text: elements.quoteInput.value.trim().slice(0, 1000),
    author: elements.quoteAuthorInput.value.trim().slice(0, 120)
  };
  try {
    await saveData();
    renderQuote();
    closeQuoteEditor();
  } catch (_) {
    // saveData displays the error; keep the editor open so the draft can be retried.
  }
}

// Daily uses the actual local day, never the date selected in the planning calendar.
function renderDaily() {
  dailyRenderedDate = getToday();
  const tasks = Array.isArray(data.settings.daily) ? data.settings.daily : [];
  const open = window.FocusForgeDaily.openDaily(tasks, dailyRenderedDate);
  elements.dailyList.replaceChildren();
  for (const task of open) {
    const row = document.createElement('div');
    row.className = 'task-row';
    const button = (label, text, className, action) => {
      const el = document.createElement('button');
      el.type = 'button'; el.className = className;
      el.textContent = text; el.title = label; el.setAttribute('aria-label', label);
      el.addEventListener('click', action);
      return el;
    };
    const persist = () => { renderDaily(); saveData().catch(() => {}); };
    const done = button('Выполнить ' + task.title, '', 'checkbox', () => {
      data.settings.daily = window.FocusForgeDaily.completeDaily(data.settings.daily, task.id, getToday());
      persist();
      elements.dailyInput.focus();
    });
    const title = document.createElement('span');
    title.className = 'title'; title.textContent = task.title;
    const edit = button('Изменить ежедневную задачу', '✎', 'task-action', () => {
      if (row.querySelector('input')) return;
      const input = document.createElement('input');
      input.className = 'title-input'; input.maxLength = 200; input.value = task.title;
      input.setAttribute('aria-label', 'Текст ежедневной задачи');
      title.replaceWith(input); input.focus(); input.select();
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape') { renderDaily(); elements.dailyInput.focus(); }
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (!input.value.trim()) return;
        data.settings.daily = data.settings.daily.map(item => item.id === task.id ? { ...item, title: input.value.trim().slice(0, 200) } : item);
        persist();
      });
    });
    const remove = button('Удалить ежедневную задачу', '×', 'task-action task-action-delete', () => {
      data.settings.daily = data.settings.daily.filter(item => item.id !== task.id);
      persist();
    });
    row.append(done, title, edit, remove);
    elements.dailyList.append(row);
  }
}
