const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  takeNotices: () => ipcRenderer.invoke('data:notices'),
  getOpenRouterConfig: () => ipcRenderer.invoke('openrouter:config'),
  sendAIRequest: async (closedTasks, pomodoroCount, apiKey) => {
    const reply = await ipcRenderer.invoke('ai:request', closedTasks, pomodoroCount, apiKey);
    if (reply.error) {
      throw new Error(reply.error);
    }
    return reply.text;
  },
  saveImage: (dataURL) => ipcRenderer.invoke('image:save', dataURL),
  copyToClipboard: (text) => ipcRenderer.invoke('clipboard:copy', text),
  setTimerState: (state) => ipcRenderer.invoke('timer:state', state),
  getSleptMs: () => ipcRenderer.invoke('timer:slept'),
  notifyTimerFinished: (mode) => ipcRenderer.invoke('timer:finished', mode),
  openExternal: (url) => ipcRenderer.invoke('external:open', url),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  closeWindow: () => ipcRenderer.invoke('window:close')
});
