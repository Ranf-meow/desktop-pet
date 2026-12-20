const { contextBridge, ipcRenderer } = require('electron');

function onEvent(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('yunoAPI', {
  // Pet window controls
  setMouseIgnore: (ignore) => ipcRenderer.send('pet:set-mouse-ignore', ignore),
  dragStart: () => ipcRenderer.invoke('pet:drag-start'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  summonPet: () => ipcRenderer.send('pet:summon'),
  openCommandWindow: (tab) => ipcRenderer.send('chat:open', tab),
  openChat: (tab) => ipcRenderer.send('chat:open', tab),
  hideChat: () => ipcRenderer.send('chat:hide'),
  showPetContextMenu: () => ipcRenderer.send('pet:context-menu'),
  notifyAnimationEnded: (state) => ipcRenderer.send('pet:animation-ended', state),
  triggerAnimation: (state) => ipcRenderer.send('pet:trigger-animation', state),
  triggerSelfTalk: () => ipcRenderer.send('pet:trigger-selftalk'),
  petClicked: (rapidCount) => ipcRenderer.send('pet:clicked', rapidCount),
  resizePet: (deltaOrAbsolute, isAbsolute) => ipcRenderer.send('pet:resize', { value: deltaOrAbsolute, isAbsolute: Boolean(isAbsolute) }),
  testSound: (category) => ipcRenderer.send('pet:test-sound', category),
  startShowcase: () => ipcRenderer.send('pet:showcase-start'),
  stopShowcase: () => ipcRenderer.send('pet:showcase-stop'),

  // Quick daily chat (on pet dock -> replies in top bubble + supports reminders!)
  sendQuickChat: (text) => ipcRenderer.invoke('pet:quick-chat', { text }),
  clearQuickChat: () => ipcRenderer.invoke('pet:clear-quick-chat'),

  // Config & Command Console History
  getInitData: () => ipcRenderer.invoke('app:get-init-data'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),
  testConnection: (cfg) => ipcRenderer.invoke('ai:test-connection', cfg),
  listModels: (cfg) => ipcRenderer.invoke('ai:list-models', cfg),
  clearHistory: () => ipcRenderer.invoke('chat:clear-history'),

  // Command Console Agent
  sendMessage: (payload) => ipcRenderer.invoke('chat:send', payload),
  abortTurn: () => ipcRenderer.send('chat:abort'),
  respondApproval: (id, approved) => ipcRenderer.send('tool:approval-response', { id, approved }),
  captureQuickScreenshot: () => ipcRenderer.invoke('chat:capture-screenshot'),

  // Listeners
  onPetState: (cb) => onEvent('pet:state', cb),
  onPetBubble: (cb) => onEvent('pet:bubble', cb),
  onPetSound: (cb) => onEvent('pet:sound', cb),
  onPetFocusChat: (cb) => onEvent('pet:focus-chat', cb),
  onConfigUpdated: (cb) => onEvent('config:updated', cb),
  onAgentEvent: (cb) => onEvent('agent:event', cb),
  onOpenSettings: (cb) => onEvent('chat:open-settings', cb),
  onFocusInput: (cb) => onEvent('chat:focus-input', cb)
});
