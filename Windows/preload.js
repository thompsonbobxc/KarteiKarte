// Bridge between the KarteiKarte window and the main process. Only these functions are available to the page.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.sendSync('app:info'),
  load: (name) => ipcRenderer.sendSync('file:load', name),
  save: (name, obj) => ipcRenderer.sendSync('file:save', name, obj),
  storeGet: (key) => ipcRenderer.sendSync('store:get', key),
  storeSet: (key, value) => ipcRenderer.send('store:set', key, value),
  sharedRead: () => ipcRenderer.invoke('shared:read'),
  sharedWrite: (obj, stamp) => ipcRenderer.invoke('shared:write', obj, stamp),
  sharedChoose: () => ipcRenderer.invoke('shared:choose'),
  sharedClear: () => ipcRenderer.send('shared:clear'),
  sharedName: () => ipcRenderer.sendSync('shared:name'),
  http: (method, url, opts) => ipcRenderer.invoke('http', method, url, opts),
  downloadXLSX: (url) => ipcRenderer.invoke('xlsx:download', url),
  importXLSX: () => ipcRenderer.invoke('xlsx:import'),
  signIn: () => ipcRenderer.invoke('auth:signIn'),
  token: () => ipcRenderer.invoke('auth:token'),
  signOut: () => ipcRenderer.send('auth:signOut'),
  cancelSignIn: () => ipcRenderer.send('auth:cancel'),
  authStatus: () => ipcRenderer.sendSync('auth:status'),
  open: (url) => ipcRenderer.send('open:url', url),
  checkForUpdate: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  updateState: () => ipcRenderer.sendSync('update:get'),
  keepAwake: (kind) => ipcRenderer.send('power:keepAwake', kind),   // 'display', 'app' or null
  readyToLeave: () => ipcRenderer.send('app:readyToLeave'),
  snapshotReady: () => ipcRenderer.send('snapshot:ready'),
  on: (channel, fn) => {
    const allowed = ['auth:state', 'update:state', 'app:focus', 'app:leaving', 'snapshot:run'];
    if (allowed.includes(channel)) ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
