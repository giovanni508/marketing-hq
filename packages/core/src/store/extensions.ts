/**
 * Le estensioni locali del backend (agenti e versioni del prompt, account e settori dei clienti, lettura dei
 * piani social) sono state promosse nei contratti (`contracts/ports.ts`, `DataStore`). Restano qui i nomi
 * usati finora, per compatibilità.
 */
import type { DataStore } from '../contracts/index.ts';

export type {
  AgentRepository,
  ClientExtrasRepository,
  ClientSectorAssignment,
  ClientSectorRef,
  InstalledAgent,
  PromptVersionRow,
  SocialReader,
} from '../contracts/index.ts';

/** Il DataStore completo (oggi coincide con quello dei contratti). */
export type HqStore = DataStore;
