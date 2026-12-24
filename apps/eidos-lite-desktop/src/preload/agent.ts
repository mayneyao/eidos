import type { DevicePrompt } from "../shared/agent/providers"
import { ipcRenderer } from "electron"
import { IPC_CHANNELS } from "../shared/contracts"
import type { AgentBridge } from "../shared/agent/contracts"

export const agentBridge: AgentBridge = {
  piProviders: (action) => ipcRenderer.invoke(IPC_CHANNELS.piProviders, action),
  onPiDevicePrompt(listener) {
    const receive = (_: Electron.IpcRendererEvent, prompt: DevicePrompt) =>
      listener(prompt)
    ipcRenderer.on(IPC_CHANNELS.piDevicePrompt, receive)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.piDevicePrompt, receive)
    }
  },
  onPiProvidersChanged(listener) {
    const receive = () => listener()
    ipcRenderer.on(IPC_CHANNELS.piProvidersChanged, receive)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.piProvidersChanged, receive)
    }
  },
  piPlugin: (id, draft, action) =>
    ipcRenderer.invoke(IPC_CHANNELS.piPlugin, id, draft, action),
  piChangeSet: (space, id, undo) =>
    ipcRenderer.invoke(IPC_CHANNELS.piChangeSet, space, id, undo),
  saveGeneratedImage: (space, image, target) =>
    ipcRenderer.invoke(IPC_CHANNELS.saveGeneratedImage, space, image, target),
  piCommand: (id, command) =>
    ipcRenderer.invoke(IPC_CHANNELS.piCommand, id, command),
  piActivity: (space, channel, activity) =>
    ipcRenderer.send(IPC_CHANNELS.piActivity, space, channel, activity),
  piSessionReady: (space) =>
    ipcRenderer.send(IPC_CHANNELS.piSessionReady, space),
  onPiOpenSession: (listener) => {
    const receive = (
      _: Electron.IpcRendererEvent,
      ...args: Parameters<typeof listener>
    ) => listener(...args)
    ipcRenderer.on(IPC_CHANNELS.piOpenSession, receive)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.piOpenSession, receive)
    }
  },
  piSkills: (change, includeSource) =>
    ipcRenderer.invoke(IPC_CHANNELS.piSkills, change, includeSource),
  piExtensions: (action) =>
    ipcRenderer.invoke(IPC_CHANNELS.piExtensions, action),
  onPiSkillsChanged: (listener) => {
    const receive = () => listener()
    ipcRenderer.on(IPC_CHANNELS.piSkillsChanged, receive)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.piSkillsChanged, receive)
    }
  },
  piSetAccess: (id, channel, sessionId, mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.piSetAccess, id, channel, sessionId, mode),
  onPiEvent: (listener) => {
    const receive = (
      _: Electron.IpcRendererEvent,
      ...args: Parameters<typeof listener>
    ) => listener(...args)
    ipcRenderer.on(IPC_CHANNELS.piEvent, receive)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.piEvent, receive)
    }
  },
}
