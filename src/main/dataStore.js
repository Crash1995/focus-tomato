const fs = require('node:fs/promises');
const path = require('node:path');

function createDefaultData() {
  return {
    sessions: [],
    tasks: [],
    stats: {
      totalXP: 0,
      level: 1,
      currentStreak: 0,
      bestStreak: 0,
      lastActiveDate: ''
    },
    settings: {
      workDuration: 25,
      breakDuration: 5,
      apiKey: ''
    }
  };
}

const BACKUP_NAME = /^data\.backup-\d{4}-\d{2}-\d{2}\.json$/;
const BACKUPS_TO_KEEP = 7;

// Рядом с data.json лежат:
// - data.backup-<дата>.json — снимок на начало дня, хранятся последние семь;
// - data.corrupt-<время>.json — файл, который не удалось прочитать;
// - data.conflict-<время>.json — версия, записанная другой копией программы.
function createDataStore(baseDirectory, { now = () => new Date() } = {}) {
  const inDirectory = (name) => path.join(baseDirectory, name);
  const dataFile = inDirectory('data.json');
  let lastGoodText = null;
  let backupDay = '';
  let hasReportedBackupFailure = false;
  let notices = [];

  async function loadData() {
    await fs.mkdir(baseDirectory, { recursive: true });
    const text = await readIfExists(dataFile);
    const stored = parseStoredData(text);
    if (!stored) {
      return recoverData(text !== null);
    }
    lastGoodText = text;
    await backupOncePerDay(text);
    return mergeWithDefaults(stored);
  }

  async function recoverData(hasBrokenFile) {
    let file = null;
    if (hasBrokenFile) {
      file = `data.corrupt-${now().getTime()}.json`;
      await fs.rename(dataFile, inDirectory(file));
    }
    const { backup, data } = await readNewestBackup();
    if (data) {
      notices.push({ type: 'restored', file, backup });
    } else if (hasBrokenFile) {
      notices.push({ type: 'reset', file });
    }
    return saveData(data || createDefaultData());
  }

  async function readNewestBackup() {
    for (const backup of (await listBackups()).reverse()) {
      const data = parseStoredData(await readIfExists(inDirectory(backup)));
      if (data) {
        return { backup, data };
      }
    }
    return { backup: null, data: null };
  }

  async function listBackups() {
    const names = await fs.readdir(baseDirectory);
    return names.filter((name) => BACKUP_NAME.test(name)).sort();
  }

  async function saveData(data) {
    await fs.mkdir(baseDirectory, { recursive: true });
    const normalizedData = mergeWithDefaults(data);
    const text = `${JSON.stringify(normalizedData, null, 2)}\n`;
    const previousText = lastGoodText;
    await keepForeignChanges(previousText);
    await writeAtomically(dataFile, text);
    lastGoodText = text;
    if (previousText !== null) {
      await backupOncePerDay(previousText);
    }
    return normalizedData;
  }

  // Файл изменил кто-то ещё: свою версию пишем, чужую откладываем рядом.
  async function keepForeignChanges(expectedText) {
    const diskText = await readIfExists(dataFile);
    if (expectedText === null || diskText === null || diskText === expectedText) {
      return;
    }
    const file = `data.conflict-${now().getTime()}.json`;
    await writeAtomically(inDirectory(file), diskText);
    notices.push({ type: 'conflict', file });
  }

  // Сбой копии не должен мешать работе с исправными данными: сообщаем один раз и пробуем дальше.
  async function backupOncePerDay(text) {
    const today = formatDay(now());
    if (backupDay === today) {
      return;
    }
    try {
      await writeBackup(`data.backup-${today}.json`, text);
      backupDay = today;
    } catch (error) {
      if (!hasReportedBackupFailure) {
        hasReportedBackupFailure = true;
        notices.push({ type: 'backup-failed', message: error.message });
      }
    }
  }

  async function writeBackup(name, text) {
    const backups = await listBackups();
    if (backups.includes(name)) {
      return;
    }
    await writeAtomically(inDirectory(name), text);
    for (const old of [...backups, name].sort().slice(0, -BACKUPS_TO_KEEP)) {
      await fs.unlink(inDirectory(old));
    }
  }

  function takeNotices() {
    const taken = notices;
    notices = [];
    return taken;
  }

  return {
    dataFile,
    loadData,
    saveData,
    takeNotices
  };
}

function formatDay(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`;
}

async function readIfExists(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return null;
  }
}

// flush сбрасывает файл на диск до rename: иначе после отключения питания он может оказаться пустым.
async function writeAtomically(file, text) {
  const tmpFile = `${file}.tmp`;
  await fs.writeFile(tmpFile, text, { encoding: 'utf8', flush: true });
  await fs.rename(tmpFile, file);
}

// null — если это не наши данные: битый JSON, пустой файл или посторонняя структура.
function parseStoredData(text) {
  if (text === null) {
    return null;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return null;
  }
  const isOurs = Array.isArray(data?.sessions) || Array.isArray(data?.tasks);
  return isOurs ? data : null;
}

function mergeWithDefaults(data) {
  const defaultData = createDefaultData();
  return {
    ...defaultData,
    ...data,
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    tasks: Array.isArray(data.tasks) ? data.tasks : [],
    stats: {
      ...defaultData.stats,
      ...(data.stats || {})
    },
    settings: {
      ...defaultData.settings,
      ...(data.settings || {})
    }
  };
}

module.exports = {
  createDefaultData,
  createDataStore,
  mergeWithDefaults
};
