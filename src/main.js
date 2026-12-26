const {
  app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification,
  powerMonitor, powerSaveBlocker, shell
} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const { createDataStore } = require('./main/dataStore');
const { AIRequestError, sendAIRequest } = require('./main/openRouterClient');

// Запуск из исходников работает на своих данных и не мешает установленной программе.
const DATA_FOLDER = app.isPackaged ? 'FocusForge' : 'FocusForge-dev';
const dataDirectory = path.join(app.getPath('appData'), DATA_FOLDER);

let mainWindow = null;
let dataStore = null;
let isQuitting = false;
let badgeTimer = null;
let sleepBlockerId = null;
let suspendedAt = 0;
let sleptMs = 0;

app.setName('FocusForge');
app.setPath('userData', dataDirectory);

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 1100,
    minHeight: 720,
    resizable: true,
    frame: false,
    title: 'FocusForge',
    backgroundColor: '#0a0a0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  // Красная кнопка прячет окно: таймер живёт в нём и должен идти дальше.
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function showMainWindow() {
  if (mainWindow?.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow?.show();
}

// Своё меню вместо стандартного: в стандартном Cmd+R перезагружает страницу и сбрасывает таймер.
function setMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' }
  ]));
}

function registerIPC() {
  ipcMain.handle('data:load', async () => dataStore.loadData());
  ipcMain.handle('data:save', async (_event, data) => dataStore.saveData(data));
  ipcMain.handle('data:notices', () => dataStore.takeNotices());
  ipcMain.handle('ai:request', async (_event, closedTasks, pomodoroCount, apiKey) => {
    // Ошибку возвращаем значением: брошенную Electron дополняет техническим префиксом.
    try {
      return { text: await sendAIRequest({ closedTasks, pomodoroCount, apiKey }) };
    } catch (error) {
      if (!(error instanceof AIRequestError)) {
        throw error;
      }
      return { error: error.message };
    }
  });
  ipcMain.handle('openrouter:config', async () => ({
    hasEnvAPIKey: false,
    defaultModel: 'openai/gpt-4o-mini'
  }));
  ipcMain.handle('image:save', async (_event, dataURL) => saveImage(dataURL));
  ipcMain.handle('clipboard:copy', async (_event, text) => {
    clipboard.writeText(String(text || ''));
  });
  ipcMain.handle('timer:state', (_event, state) => setTimerState(state));
  ipcMain.handle('timer:finished', (_event, mode) => notifyTimerFinished(mode));
  ipcMain.handle('timer:slept', () => sleptMs + (suspendedAt ? Date.now() - suspendedAt : 0));
  ipcMain.handle('external:open', async (_event, url) => {
    if (String(url).startsWith('https://openrouter.ai/')) {
      await shell.openExternal(url);
    }
  });
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:close', () => mainWindow?.close());
}

function setTimerState(state) {
  clearInterval(badgeTimer);
  if (sleepBlockerId !== null) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
  const endTime = Number(state?.endTime) || 0;
  if (!endTime) {
    app.dock?.setBadge('');
    return;
  }
  const updateBadge = () => {
    const seconds = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
    const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
    app.dock?.setBadge(`${minutes}:${String(seconds % 60).padStart(2, '0')}`);
  };
  updateBadge();
  badgeTimer = setInterval(updateBadge, 1000);
  sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
}

function notifyTimerFinished(mode) {
  if (mainWindow?.isFocused()) {
    return;
  }
  const isWork = mode === 'work';
  const notification = new Notification({
    title: isWork ? '🍅 Помидор готов' : 'Перерыв закончился',
    body: isWork ? 'Время отдохнуть.' : 'Можно начинать следующий помидор.',
    silent: true
  });
  notification.on('click', showMainWindow);
  notification.show();
  app.dock?.bounce('critical');
}

async function saveImage(dataURL) {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Сохранить карточку',
    defaultPath: `FocusForge-${new Date().toISOString().slice(0, 10)}.png`,
    filters: [{ name: 'PNG Image', extensions: ['png'] }]
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  const base64Data = String(dataURL).replace(/^data:image\/png;base64,/, '');
  await fs.writeFile(result.filePath, Buffer.from(base64Data, 'base64'));
  return { saved: true, filePath: result.filePath };
}

function start() {
  dataStore = createDataStore(dataDirectory);
  registerIPC();
  setMenu();
  powerMonitor.on('suspend', () => { suspendedAt = Date.now(); });
  powerMonitor.on('resume', () => {
    sleptMs += suspendedAt ? Date.now() - suspendedAt : 0;
    suspendedAt = 0;
  });

  const iconPath = path.join(__dirname, '..', 'assets', 'icon.png');
  if (process.platform === 'darwin') {
    app.dock.setIcon(nativeImage.createFromPath(iconPath));
  }

  createMainWindow();
  app.on('activate', showMainWindow);
}

app.on('before-quit', () => { isQuitting = true; });
app.on('window-all-closed', () => app.quit());

// Две копии с одним data.json затирали бы изменения друг друга.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showMainWindow);
  app.whenReady().then(start);
} else {
  app.quit();
}
