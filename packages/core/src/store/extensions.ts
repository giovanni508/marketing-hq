/**
 * Le estensioni locali del backend (agenti e versioni del prompt, account e settori dei clienti, lettura dei
 * piani social) sono state promosse nei contratti (`contracts/ports.ts`, `DataStore`). Restano qui i nomi
 * usati finora, per compatibilità.
 */
import type { DataStore } from '../contracts/index.ts';
import type { DraftFileRepository } from './draft-files.ts';
import type { SituationReader } from './situation.ts';

export type {
  AgentRepository,
  ClientExtrasRepository,
  ClientSectorAssignment,
  ClientSectorRef,
  InstalledAgent,
  PromptVersionRow,
  SocialReader,
} from '../contracts/index.ts';

/**
 * Il DataStore completo: quello dei contratti più i file delle bozze e le letture per la situazione di HQ (facoltativi per
 * gli store di prova).
 */
export type HqStore = DataStore & { draftFiles?: DraftFileRepository; situation?: SituationReader };
