import { contextBridge, ipcRenderer } from 'electron';

/**
 * Ponte tra la finestra e l'app: solo azioni con nome (nessun accesso a Node, a file o a indirizzi liberi). La finestra
 * riceve lo stato già pronto (`AppSnapshot`) e chiede le azioni della guida.
 */
const ACTIONS = [
  'check-claude',
  'open-install',
  'login',
  'logout',
  'set-agency',
  'connect-drive',
  'disconnect-drive',
  'set-autostart',
  'open-web',
  'finish',
] as const;

contextBridge.exposeInMainWorld('hq', {
  state: (): Promise<unknown> => ipcRenderer.invoke('hq:state'),
  action: (name: (typeof ACTIONS)[number], arg?: unknown): Promise<unknown> => {
    if (!ACTIONS.includes(name)) return Promise.reject(new Error('azione sconosciuta'));
    return ipcRenderer.invoke('hq:action', name, arg);
  },
  onState: (cb: (snapshot: unknown) => void): void => {
    ipcRenderer.on('hq:state', (_e, snapshot) => cb(snapshot));
  },
});
