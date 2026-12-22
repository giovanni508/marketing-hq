import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  DEMO_USER_IDS,
  type HqEvent,
  InMemoryEventBus,
  MemoryDriveClient,
  PILOT_CLIENT_ID,
  WORKSPACE_IDS,
} from '@hq/core';
import { devices, driveFolders } from '@hq/core/fixtures';
import { PgliteDataStore } from '../src/pglite.ts';

export const U = DEMO_USER_IDS;
export const WS = WORKSPACE_IDS.salesProcess;
export const CLIENT = PILOT_CLIENT_ID;
export const AGENTS_DIR = fileURLToPath(new URL('../../core/test/fixtures/agents', import.meta.url));

export const DEVICE = {
  pcUfficio: devices.find((d) => d.userId === U.giovanni)!.id,
  socio: devices.find((d) => d.userId === U.socio)!.id,
  operatore: devices.find((d) => d.userId === U.operatore)!.id,
};

export interface World {
  root: PgliteDataStore;
  capo: PgliteDataStore;
  manager: PgliteDataStore;
  operatore: PgliteDataStore;
  viewer: PgliteDataStore;
  registry: AgentRegistry;
  bus: InMemoryEventBus;
  events: HqEvent[];
  drive: MemoryDriveClient;
  close(): Promise<void>;
}

/** Mondo di prova: PGlite con seed demo, agenti di esempio installati dal registry, Drive in memoria. */
export async function createWorld(): Promise<World> {
  const root = await PgliteDataStore.create();
  const capo = root.asUser(U.giovanni);
  const registry = new AgentRegistry({ store: capo, agentsDir: AGENTS_DIR });
  await registry.sync(WS);
  await capo.clients.upsertDriveFolders(driveFolders.map(({ id: _id, createdAt: _c, ...f }) => f));
  const bus = new InMemoryEventBus();
  const events: HqEvent[] = [];
  bus.subscribeAll((e) => void events.push(e));
  const drive = new MemoryDriveClient();
  drive.createRoot('Palestra Demo Pilota', '1DemoPilotRootFolderId000');
  return {
    root,
    capo,
    manager: root.asUser(U.socio),
    operatore: root.asUser(U.operatore),
    viewer: root.asUser(U.ospite),
    registry,
    bus,
    events,
    drive,
    close: () => root.close(),
  };
}

/** Lavori a orario accesi per l'agenzia (decisione 551): senza, dello scheduler parte solo ciò che segue un ok. */
export const switchOnSchedule = (w: World, since = '2026-12-01T00:00:00.000Z') =>
  w.capo.workspaces.updateSettings(WS, { automationsOnSince: since });

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const errorOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("attesa un'eccezione");
};
