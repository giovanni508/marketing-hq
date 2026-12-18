import {
  ClientAssignment,
  Device,
  Member,
  Presence,
  Workspace,
  WorkspaceSettings,
} from '../contracts/workspace.ts';
import { DEFAULT_FOLDER_TEMPLATE } from '../defaults/folder-template.ts';
import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '../defaults/ids.ts';
import { fid, fx, T } from './helpers.ts';

const WS = WORKSPACE_IDS;
const U = DEMO_USER_IDS;

export const workspaces = [
  fx(Workspace, { id: WS.giovanni, slug: 'giovanni', name: 'Giovanni', createdAt: T.yesterday }),
  fx(Workspace, {
    id: WS.salesProcess,
    slug: 'sales-process',
    name: 'Sales Process',
    createdAt: T.yesterday,
  }),
];

export const DEVICE_IDS = {
  pcUfficio: fid('device:pc-ufficio'),
  portatileSocio: fid('device:portatile-socio'),
  portatileOperatore: fid('device:portatile-operatore'),
} as const;

export const workspaceSettings = workspaces.map((w) =>
  fx(WorkspaceSettings, {
    workspaceId: w.id,
    monthlySpendCapEur: 0,
    preferredDeviceId: null,
    folderTemplate: DEFAULT_FOLDER_TEMPLATE,
    expectedAgencyAccounts: {},
    timezone: 'Europe/Rome',
    briefingTime: '08:00',
    updatedAt: T.yesterday,
  }),
);

/** Persone finte di docs/DOMANDE.md: Giovanni è Capo in entrambi i workspace. */
export const members = [
  fx(Member, {
    id: fid('member:giovanni:giovanni'),
    workspaceId: WS.giovanni,
    userId: U.giovanni,
    role: 'capo',
    displayName: 'Giovanni',
    email: 'giovanni@example.com',
    avatarColor: '#F1B855',
    createdAt: T.yesterday,
  }),
  fx(Member, {
    id: fid('member:sales:giovanni'),
    workspaceId: WS.salesProcess,
    userId: U.giovanni,
    role: 'capo',
    displayName: 'Giovanni',
    email: 'giovanni@example.com',
    avatarColor: '#F1B855',
    createdAt: T.yesterday,
  }),
  fx(Member, {
    id: fid('member:sales:socio'),
    workspaceId: WS.salesProcess,
    userId: U.socio,
    role: 'manager',
    displayName: 'Socio Demo',
    email: 'socio.demo@example.com',
    avatarColor: '#86BBEA',
    createdAt: T.yesterday,
  }),
  fx(Member, {
    id: fid('member:sales:operatore'),
    workspaceId: WS.salesProcess,
    userId: U.operatore,
    role: 'operatore',
    displayName: 'Operatore Demo',
    email: 'operatore.demo@example.com',
    avatarColor: '#86EADB',
    createdAt: T.yesterday,
  }),
  fx(Member, {
    id: fid('member:sales:ospite'),
    workspaceId: WS.salesProcess,
    userId: U.ospite,
    role: 'viewer',
    displayName: 'Ospite Demo',
    email: 'ospite.demo@example.com',
    avatarColor: '#CF86EA',
    createdAt: T.yesterday,
  }),
];

export const clientAssignments = [U.giovanni, U.socio, U.operatore].map((userId) =>
  fx(ClientAssignment, {
    workspaceId: WS.salesProcess,
    clientId: PILOT_CLIENT_ID,
    userId,
    createdAt: T.yesterday,
  }),
);

export const devices = [
  fx(Device, {
    id: DEVICE_IDS.pcUfficio,
    workspaceId: WS.salesProcess,
    userId: U.giovanni,
    machineId: 'machine-pc-ufficio',
    name: 'PC Ufficio',
    platform: 'windows',
    appVersion: '0.1.0',
    capabilities: ['claude', 'google-drive', 'meta-ads', 'ghl', 'hq-memory'],
    lastSeenAt: T.now,
    createdAt: T.yesterday,
  }),
  fx(Device, {
    id: DEVICE_IDS.portatileSocio,
    workspaceId: WS.salesProcess,
    userId: U.socio,
    machineId: 'machine-portatile-socio',
    name: 'Portatile di Socio Demo',
    platform: 'macos',
    appVersion: '0.1.0',
    capabilities: ['claude', 'google-drive', 'hq-memory'],
    lastSeenAt: T.now,
    createdAt: T.yesterday,
  }),
  fx(Device, {
    id: DEVICE_IDS.portatileOperatore,
    workspaceId: WS.salesProcess,
    userId: U.operatore,
    machineId: 'machine-portatile-operatore',
    name: 'Portatile di Operatore Demo',
    platform: 'windows',
    appVersion: '0.1.0',
    capabilities: ['claude', 'google-drive', 'ghl', 'hq-memory'],
    lastSeenAt: T.noon,
    createdAt: T.yesterday,
  }),
];

export const presence = [
  fx(Presence, {
    workspaceId: WS.salesProcess,
    userId: U.giovanni,
    deviceId: DEVICE_IDS.pcUfficio,
    clientId: PILOT_CLIENT_ID,
    view: 'approvazioni',
    editingDraftId: null,
    lastSeenAt: T.now,
  }),
  fx(Presence, {
    workspaceId: WS.salesProcess,
    userId: U.socio,
    deviceId: DEVICE_IDS.portatileSocio,
    clientId: PILOT_CLIENT_ID,
    view: 'cliente',
    editingDraftId: fid('draft:tony:pacchetto'),
    lastSeenAt: T.now,
  }),
];
