import { AGENT_CATALOG } from '../catalog/agents.ts';
import {
  Client,
  ClientAccount,
  ClientAgentToggle,
  ClientSector,
  DEFAULT_ENABLED_AGENTS,
} from '../contracts/client.ts';
import { DriveFileEntry, DriveFolder, folderTemplatePaths } from '../contracts/drive.ts';
import { SectorNode } from '../contracts/taxonomy.ts';
import { DEFAULT_FOLDER_TEMPLATE } from '../defaults/folder-template.ts';
import { DEMO_USER_IDS, PILOT_CLIENT_ID, sectorId, WORKSPACE_IDS } from '../defaults/ids.ts';
import { DEFAULT_TAXONOMY } from '../defaults/taxonomy.ts';
import { fid, fx, T } from './helpers.ts';

const WS = WORKSPACE_IDS.salesProcess;

/** Settori del workspace Sales Process (stessi id del seed). */
export const sectors = DEFAULT_TAXONOMY.flatMap((root) => [
  fx(SectorNode, {
    id: sectorId(WS, root.slug),
    workspaceId: WS,
    slug: root.slug,
    name: root.name,
    parentId: null,
    description: root.description ?? null,
  }),
  ...root.children.map((c) =>
    fx(SectorNode, {
      id: sectorId(WS, c.slug),
      workspaceId: WS,
      slug: c.slug,
      name: c.name,
      parentId: sectorId(WS, root.slug),
      description: c.description ?? null,
    }),
  ),
]);

/** Cliente pilota finto (docs/DOMANDE.md, punto 4). */
export const pilotClient = fx(Client, {
  id: PILOT_CLIENT_ID,
  workspaceId: WS,
  slug: 'palestra-demo-pilota',
  name: 'Palestra Demo Pilota',
  status: 'active',
  logoUrl: null,
  website: 'https://example.com',
  description: 'Palestra di quartiere con sala pesi, corsi di gruppo e personal training.',
  brandVoice: 'Diretto, motivante, mai aggressivo. Dai del tu. Niente promesse di risultati garantiti.',
  services: ['Abbonamento sala pesi', 'Corsi di gruppo', 'Personal training'],
  priceList: { mensile: 49, trimestrale: 129, annuale: 449, personal_10_sedute: 350 },
  competitors: [{ name: 'Palestra Concorrente Demo', website: 'https://example.org' }],
  monthlySpendCapEur: null,
  createdAt: T.yesterday,
  updatedAt: T.yesterday,
});

export const clientAccounts = [
  fx(ClientAccount, {
    id: fid('account:ghl'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    service: 'ghl',
    kind: 'location',
    externalId: 'loc_demo_001',
    label: 'Location demo',
    createdAt: T.yesterday,
  }),
  fx(ClientAccount, {
    id: fid('account:meta'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    service: 'meta-ads',
    kind: 'ad_account',
    externalId: 'act_demo_001',
    label: 'Ad account demo',
    createdAt: T.yesterday,
  }),
];

export const clientSectors = [
  fx(ClientSector, {
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    sectorId: sectorId(WS, 'fitness'),
    confidence: 0.94,
    source: 'agent',
    confirmed: true,
    isPrimary: true,
    createdAt: T.yesterday,
  }),
];

/**
 * Toggle degli agenti sul cliente pilota. Default di un cliente nuovo: solo Charles Xavier, Victor Stone, Alfred.
 * Nelle fixture il Capo ha già acceso anche i due pilota Tony Stark e Clark Kent.
 */
export const PILOT_ENABLED_AGENTS: readonly string[] = [
  ...DEFAULT_ENABLED_AGENTS,
  'tony-stark',
  'clark-kent',
];

export const clientAgentToggles = AGENT_CATALOG.map((a) => {
  const enabled = PILOT_ENABLED_AGENTS.includes(a.slug);
  const isDefault = (DEFAULT_ENABLED_AGENTS as readonly string[]).includes(a.slug);
  return fx(ClientAgentToggle, {
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    agentSlug: a.slug,
    enabled,
    updatedBy: enabled && !isDefault ? DEMO_USER_IDS.giovanni : null,
    updatedAt: enabled && !isDefault ? T.morning : T.yesterday,
  });
});

const DRIVE_ROOT = '1DemoPilotRootFolderId000';

export const driveFolders = [
  fx(DriveFolder, {
    id: fid('drive:root'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    driveFolderId: DRIVE_ROOT,
    logicalPath: '',
    url: `https://drive.google.com/drive/folders/${DRIVE_ROOT}`,
    isRoot: true,
    createdAt: T.yesterday,
  }),
  ...folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE).map((path, i) =>
    fx(DriveFolder, {
      id: fid(`drive:${path}`),
      workspaceId: WS,
      clientId: PILOT_CLIENT_ID,
      driveFolderId: `1DemoFolder${String(i).padStart(3, '0')}xxxxxxxx`,
      logicalPath: path,
      url: `https://drive.google.com/drive/folders/1DemoFolder${String(i).padStart(3, '0')}xxxxxxxx`,
      isRoot: false,
      createdAt: T.yesterday,
    }),
  ),
];

export const driveFiles = [
  fx(DriveFileEntry, {
    id: fid('file:logo'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    driveFileId: '1DemoFileLogo0000000',
    name: 'logo-palestra.png',
    mimeType: 'image/png',
    logicalPath: '01_Materiali cliente',
    url: 'https://drive.google.com/file/d/1DemoFileLogo0000000/view',
    sizeBytes: 48_213,
    modifiedAt: T.morning,
    uploadedByName: 'Socio Demo',
    runId: null,
    draftId: null,
    indexedAt: T.morningPlus5,
  }),
  fx(DriveFileEntry, {
    id: fid('file:listino'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    driveFileId: '1DemoFileListino00000',
    name: 'Listino 2027.pdf',
    mimeType: 'application/pdf',
    logicalPath: '01_Materiali cliente',
    url: 'https://drive.google.com/file/d/1DemoFileListino00000/view',
    sizeBytes: 183_400,
    modifiedAt: T.morning,
    uploadedByName: 'Socio Demo',
    runId: null,
    draftId: null,
    indexedAt: T.morningPlus5,
  }),
  fx(DriveFileEntry, {
    id: fid('file:briefing'),
    workspaceId: WS,
    clientId: PILOT_CLIENT_ID,
    driveFileId: '1DemoFileBriefing0000',
    name: '2026-12-18_charles-xavier_Briefing del mattino',
    mimeType: 'application/vnd.google-apps.document',
    logicalPath: '06_Report/Briefing',
    url: 'https://docs.google.com/document/d/1DemoFileBriefing0000/edit',
    sizeBytes: null,
    modifiedAt: T.morningPlus5,
    uploadedByName: null,
    runId: fid('run:charles:briefing'),
    draftId: null,
    indexedAt: T.morningPlus5,
  }),
];
